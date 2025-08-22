import { supabase } from '@/integrations/supabase/client';
import { RealtimeChannel } from '@supabase/supabase-js';

export interface RealtimeConnectionResult {
  success: boolean;
  error?: string;
  channel?: RealtimeChannel;
}

export class RealtimeConnectionFixer {
  private static instance: RealtimeConnectionFixer;
  private channels: Map<string, RealtimeChannel> = new Map();
  private retryAttempts: Map<string, number> = new Map();
  
  private readonly MAX_RETRIES = 3;
  private readonly RETRY_DELAY = 2000;
  private readonly CONNECTION_TIMEOUT = 10000;

  static getInstance(): RealtimeConnectionFixer {
    if (!RealtimeConnectionFixer.instance) {
      RealtimeConnectionFixer.instance = new RealtimeConnectionFixer();
    }
    return RealtimeConnectionFixer.instance;
  }

  /**
   * اتصال محسن بقناة Real-time مع معالجة CHANNEL_ERROR
   */
  async connectWithRetry(
    channelName: string,
    table: string,
    filter?: { column: string; value: string },
    onData?: (payload: any) => void,
    onError?: (error: string) => void
  ): Promise<RealtimeConnectionResult> {
    
    // تنظيف القناة الموجودة إذا كانت موجودة
    this.disconnectChannel(channelName);
    
    const retryCount = this.retryAttempts.get(channelName) || 0;
    
    if (retryCount >= this.MAX_RETRIES) {
      const error = `❌ فشل الاتصال بعد ${this.MAX_RETRIES} محاولات`;
      console.error(error);
      if (onError) onError(error);
      return { success: false, error };
    }

    return new Promise((resolve) => {
      console.log(`🔄 محاولة اتصال ${retryCount + 1}/${this.MAX_RETRIES} للقناة: ${channelName}`);
      
      // إنشاء قناة جديدة مع timestamp فريد
      const uniqueChannelName = `${channelName}-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
      
      let channelBuilder = supabase.channel(uniqueChannelName);
      
      // إعداد مراقبة التغييرات
      if (filter) {
        channelBuilder = channelBuilder.on(
          'postgres_changes',
          {
            event: '*',
            schema: 'public',
            table: table,
            filter: `${filter.column}=eq.${filter.value}`
          },
          (payload) => {
            console.log(`📨 تحديث من ${table}:`, payload);
            if (onData) onData(payload);
          }
        );
      } else {
        channelBuilder = channelBuilder.on(
          'postgres_changes',
          {
            event: '*',
            schema: 'public',
            table: table
          },
          (payload) => {
            console.log(`📨 تحديث من ${table}:`, payload);
            if (onData) onData(payload);
          }
        );
      }

      // إعداد timeout للاتصال
      const connectionTimeout = setTimeout(() => {
        console.error(`⏰ انتهت مهلة الاتصال للقناة: ${uniqueChannelName}`);
        this.disconnectChannel(channelName);
        
        // إعادة المحاولة
        this.retryAttempts.set(channelName, retryCount + 1);
        setTimeout(() => {
          this.connectWithRetry(channelName, table, filter, onData, onError)
            .then(resolve);
        }, this.RETRY_DELAY);
      }, this.CONNECTION_TIMEOUT);

      // الاشتراك بالقناة
      channelBuilder.subscribe(async (status) => {
        console.log(`📡 حالة القناة ${uniqueChannelName}: ${status}`);
        
        clearTimeout(connectionTimeout);
        
        if (status === 'SUBSCRIBED') {
          console.log(`✅ تم الاتصال بنجاح بالقناة: ${channelName}`);
          this.channels.set(channelName, channelBuilder);
          this.retryAttempts.delete(channelName);
          
          resolve({
            success: true,
            channel: channelBuilder
          });
          
        } else if (status === 'CHANNEL_ERROR') {
          console.error(`❌ خطأ في القناة: ${uniqueChannelName}`);
          
          // تنظيف القناة المعطلة
          supabase.removeChannel(channelBuilder);
          
          // فحص السبب المحتمل للخطأ
          const diagnosisResult = await this.diagnoseProblem();
          console.log('🔍 نتيجة التشخيص:', diagnosisResult);
          
          // إعادة المحاولة
          this.retryAttempts.set(channelName, retryCount + 1);
          setTimeout(() => {
            this.connectWithRetry(channelName, table, filter, onData, onError)
              .then(resolve);
          }, this.RETRY_DELAY);
          
        } else if (status === 'TIMED_OUT') {
          console.warn(`⏰ انتهت مهلة القناة: ${uniqueChannelName}`);
          
          supabase.removeChannel(channelBuilder);
          this.retryAttempts.set(channelName, retryCount + 1);
          setTimeout(() => {
            this.connectWithRetry(channelName, table, filter, onData, onError)
              .then(resolve);
          }, this.RETRY_DELAY);
          
        } else if (status === 'CLOSED') {
          console.log(`🔌 تم إغلاق القناة: ${uniqueChannelName}`);
          resolve({ success: false, error: 'القناة مغلقة' });
        }
      });
    });
  }

  /**
   * تشخيص المشاكل المحتملة
   */
  private async diagnoseProblem(): Promise<{
    database: boolean;
    auth: boolean;
    realtime: boolean;
    issues: string[];
  }> {
    const issues: string[] = [];
    let database = false;
    let auth = false;
    let realtime = false;

    try {
      // فحص الاتصال بقاعدة البيانات
      const { data, error } = await supabase.from('orders').select('count').limit(1);
      if (!error) {
        database = true;
      } else {
        issues.push('مشكلة في الاتصال بقاعدة البيانات');
      }
    } catch (error) {
      issues.push('خطأ في الاتصال بالخادم');
    }

    try {
      // فحص حالة المصادقة  
      const { data: session } = await supabase.auth.getSession();
      if (session.session) {
        auth = true;
      } else {
        issues.push('المستخدم غير مسجل دخول (anon mode)');
      }
    } catch (error) {
      issues.push('خطأ في المصادقة');
    }

    // فحص إعدادات Real-time (محاولة سريعة)
    try {
      const testChannel = supabase.channel(`test-${Date.now()}`);
      await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => {
          issues.push('Real-time غير متاح أو غير مفعل');
          supabase.removeChannel(testChannel);
          reject();
        }, 3000);

        testChannel.subscribe((status) => {
          clearTimeout(timeout);
          if (status === 'SUBSCRIBED') {
            realtime = true;
            supabase.removeChannel(testChannel);
            resolve(true);
          } else {
            supabase.removeChannel(testChannel);
            reject();
          }
        });
      });
    } catch (error) {
      if (!issues.some(issue => issue.includes('Real-time'))) {
        issues.push('Real-time غير متاح أو غير مفعل في المشروع');
      }
    }

    return { database, auth, realtime, issues };
  }

  /**
   * قطع الاتصال بقناة محددة
   */
  disconnectChannel(channelName: string): void {
    const channel = this.channels.get(channelName);
    if (channel) {
      console.log(`🔌 قطع الاتصال بالقناة: ${channelName}`);
      supabase.removeChannel(channel);
      this.channels.delete(channelName);
    }
  }

  /**
   * قطع الاتصال بجميع القنوات
   */
  disconnectAll(): void {
    console.log(`🔌 قطع الاتصال بجميع القنوات (${this.channels.size})`);
    this.channels.forEach((channel, name) => {
      supabase.removeChannel(channel);
    });
    this.channels.clear();
    this.retryAttempts.clear();
  }

  /**
   * احصائيات الاتصالات
   */
  getConnectionStats(): {
    activeChannels: number;
    retryingChannels: number;
    channelNames: string[];
  } {
    return {
      activeChannels: this.channels.size,
      retryingChannels: this.retryAttempts.size,
      channelNames: Array.from(this.channels.keys())
    };
  }
}

// Export singleton instance
export const realtimeConnectionFixer = RealtimeConnectionFixer.getInstance();
