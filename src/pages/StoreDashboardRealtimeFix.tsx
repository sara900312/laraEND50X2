import React, { useState, useEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import OrderDetails from "@/components/OrderDetails";
import { EnhancedOrderCard } from "@/components/orders/EnhancedOrderCard";
import { OrderItems } from "@/components/orders/OrderItems";
import { ErrorBoundary } from "@/components/ui/ErrorBoundary";
import { ArabicText } from "@/components/ui/arabic-text";
import { ReturnReasonDialog } from "@/components/orders/ReturnReasonDialog";
import { handleError, logError } from "@/utils/errorHandling";
import { LanguageToggle } from "@/components/ui/LanguageToggle";
import { ThemeToggle } from "@/components/ui/ThemeToggle";
import { useLanguage } from "@/contexts/LanguageContext";
import { runStoreNamesFix } from "@/utils/fixStoreNames";
import { realtimeConnectionFixer } from "@/utils/realtimeConnectionFix";
import {
  LogOut,
  Package,
  Clock,
  CheckCircle,
  XCircle,
  Loader2,
  Eye,
  RefreshCw,
  User,
  UserX,
  Wifi,
  WifiOff,
  AlertTriangle,
  Info,
} from "lucide-react";

interface Order {
  order_id: string;
  order_code: string;
  customer_name: string;
  customer_phone: string;
  delivery_address: string;
  total_amount: number;
  order_status: string;
  created_at: string;
  assigned_store_id: string;
  store_response_status: string;
  items: any[];
}

interface Store {
  id: string;
  store_name: string;
  store_type: string;
  contact_info: string;
  is_active: boolean;
  created_at: string;
}

export default function StoreDashboardRealtimeFix() {
  const [store, setStore] = useState<Store | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [isRealtimeConnected, setIsRealtimeConnected] = useState(false);
  const [realtimeErrors, setRealtimeErrors] = useState<string[]>([]);
  const [returnDialogOpen, setReturnDialogOpen] = useState(false);
  const [orderToReturn, setOrderToReturn] = useState<Order | null>(null);
  
  const navigate = useNavigate();
  const { toast } = useToast();
  const { language } = useLanguage();
  const channelRef = useRef<any>(null);
  const pollingIntervalRef = useRef<NodeJS.Timeout | null>(null);

  useEffect(() => {
    const storeId = localStorage.getItem("currentStoreId");
    if (!storeId) {
      toast({
        title: "خطأ في تسجيل الدخول",
        description: "يرجى تسجيل الدخول أولاً",
        variant: "destructive",
      });
      navigate("/store-login");
      return;
    }

    console.log("🏪 Store Dashboard تم تحميله للمتجر:", storeId);
    
    const initializeStore = async () => {
      try {
        setLoading(true);
        
        // الحصول على بيانات المتجر
        const { data: storeData, error: storeError } = await supabase
          .from("stores")
          .select("*")
          .eq("id", storeId)
          .single();

        if (storeError) {
          console.error("❌ خطأ في الحصول على بيانات المتجر:", storeError);
          toast({
            title: "خطأ في تحميل بيانات المتجر",
            description: "تعذر الحصول على بيانات المتجر",
            variant: "destructive",
          });
          return;
        }

        setStore(storeData);
        console.log("✅ تم تحميل بيانات المتجر:", storeData.store_name);

        // تحميل الطلبات
        await fetchOrders(storeId, true);
        
        // إعداد Real-time محسن
        await setupRealtimeSubscription(storeId);
        
      } catch (error) {
        console.error("❌ خطأ في تهيئة المتجر:", error);
        toast({
          title: "خطأ في تحميل البيانات",
          description: "تعذر تحميل بيانات المتجر والطلبات",
          variant: "destructive",
        });
      } finally {
        setLoading(false);
      }
    };

    initializeStore();

    // تنظيف عند إلغاء المكون
    return () => {
      console.log("🧹 تنظيف Real-time connections...");
      if (channelRef.current) {
        realtimeConnectionFixer.disconnectChannel(`store-orders-${storeId}`);
        channelRef.current = null;
      }
      if (pollingIntervalRef.current) {
        clearInterval(pollingIntervalRef.current);
        pollingIntervalRef.current = null;
      }
    };
  }, [navigate, toast]);

  // دالة تحميل الطلبات
  const fetchOrders = async (storeId: string, showLoading = true) => {
    try {
      if (showLoading) setLoading(true);
      
      console.log("📦 جلب الطلبات للمتجر:", storeId);

      const { data: ordersData, error: ordersError } = await supabase
        .from("orders")
        .select(`
          *,
          order_items (
            *,
            products (
              product_name,
              selling_price
            )
          )
        `)
        .eq("assigned_store_id", storeId)
        .order("created_at", { ascending: false });

      if (ordersError) {
        console.error("❌ خطأ في جلب الطلبات:", ordersError);
        throw ordersError;
      }

      const formattedOrders = ordersData?.map((order: any) => ({
        ...order,
        items: order.order_items || []
      })) || [];

      setOrders(formattedOrders);
      console.log(`✅ تم جلب ${formattedOrders.length} طلب للمتجر`);

    } catch (error) {
      console.error("❌ خطأ في جلب الطلبات:", error);
      toast({
        title: "خطأ في تحميل الطلبات",
        description: "تعذر تحميل قائمة الطلبات",
        variant: "destructive",
      });
    } finally {
      if (showLoading) setLoading(false);
    }
  };

  // إعداد Real-time محسن مع معالجة CHANNEL_ERROR
  const setupRealtimeSubscription = async (storeId: string) => {
    console.log('📡 بدء إعداد اتصال Real-time محسن للمتجر:', storeId);
    
    // إزالة الاتصال السابق
    if (channelRef.current) {
      realtimeConnectionFixer.disconnectChannel(`store-orders-${storeId}`);
      channelRef.current = null;
    }
    
    setIsRealtimeConnected(false);
    setRealtimeErrors([]);

    try {
      const result = await realtimeConnectionFixer.connectWithRetry(
        `store-orders-${storeId}`,
        'orders',
        { column: 'assigned_store_id', value: storeId },
        (payload) => {
          console.log('📨 تحديث Real-time محسن:', payload);
          
          const orderData = payload.new || payload.old;
          if (!orderData) return;

          if (payload.eventType === 'INSERT') {
            console.log('🆕 طلب جديد تم تعيينه للمتجر');
            fetchOrders(storeId, false);
            toast({
              title: "طلب جديد! 🎉",
              description: `تم تعيين طلب جديد للمتجر - كود: ${orderData.order_code || orderData.id.slice(0, 8)}`,
            });
          } else if (payload.eventType === 'UPDATE') {
            console.log('🔄 تحديث طلب في المتجر');
            
            setOrders(prevOrders => {
              const orderExists = prevOrders.find(o => o.order_id === orderData.id);
              if (orderExists) {
                console.log('🔄 تحديث محلي للطلب:', orderData.id);
                return prevOrders.map(order => 
                  order.order_id === orderData.id 
                    ? {
                        ...order,
                        order_status: orderData.order_status || order.order_status,
                        store_response_status: orderData.store_response_status || order.store_response_status,
                        customer_name: orderData.customer_name || order.customer_name,
                        total_amount: orderData.total_amount || order.total_amount
                      }
                    : order
                );
              } else {
                console.log('🔄 الطلب غير موجود، إعادة تحميل القائمة');
                fetchOrders(storeId, false);
                return prevOrders;
              }
            });

            // إشعار للتحديثات المهمة
            if (orderData.order_status && ['delivered', 'returned', 'customer_rejected'].includes(orderData.order_status)) {
              const statusMessages = {
                delivered: "تم تسليم الطلب ✅",
                returned: "تم إرجاع الطلب 🔄", 
                customer_rejected: "تم رفض الطلب من الزبون 🚫"
              };
              toast({
                title: "تحديث حالة الطلب",
                description: statusMessages[orderData.order_status as keyof typeof statusMessages] || "تم تحديث الطلب",
              });
            }
          } else if (payload.eventType === 'DELETE') {
            console.log('🗑️ حذف طلب من المتجر');
            setOrders(prevOrders => 
              prevOrders.filter(order => order.order_id !== orderData.id)
            );
            toast({
              title: "تم حذف طلب",
              description: "تم حذف أحد الطلبات من النظام",
              variant: "destructive"
            });
          }
        },
        (error) => {
          console.error('❌ خطأ في Real-time:', error);
          setIsRealtimeConnected(false);
          setRealtimeErrors(prev => [...prev, error]);
          
          // إعداد polling كبديل عند الفشل النهائي
          setupPollingFallback(storeId);
          
          toast({
            title: "خطأ في الاتصال 📡",
            description: "تم التبديل إلى وضع التحديث الدوري",
            variant: "destructive"
          });
        }
      );

      if (result.success) {
        setIsRealtimeConnected(true);
        setRealtimeErrors([]);
        channelRef.current = result.channel || null;
        console.log('✅ ت�� إعداد Real-time بنجاح مع الحل المحسن');
        toast({
          title: "متصل بالنظام 📡",
          description: "سيتم تحديث الطلبات تلقائياً",
        });
      } else {
        setIsRealtimeConnected(false);
        setRealtimeErrors(prev => [...prev, result.error || 'فشل الاتصال']);
        console.error('❌ فشل إعداد Real-time:', result.error);
        
        // إعداد polling كبديل
        setupPollingFallback(storeId);
      }

    } catch (error) {
      console.error('❌ خطأ عام في إعداد Real-time:', error);
      setIsRealtimeConnected(false);
      const errorMsg = `خطأ في إعداد Real-time: ${error instanceof Error ? error.message : error}`;
      setRealtimeErrors(prev => [...prev, errorMsg]);
      
      // إعداد polling كبديل
      setupPollingFallback(storeId);
      
      toast({
        title: "خطأ في الاتصال 📡",
        description: "تم التبديل إلى وضع التحديث الدوري",
        variant: "destructive"
      });
    }
  };

  // إعداد polling كبديل إذا فشل Real-time
  const setupPollingFallback = (storeId: string) => {
    console.log('🔄 إعداد polling كبديل لـ Real-time...');
    
    // تنظيف أي polling سابق
    if (pollingIntervalRef.current) {
      clearInterval(pollingIntervalRef.current);
    }

    // إعداد polling كل 10 ثوان
    pollingIntervalRef.current = setInterval(() => {
      console.log('⏰ تحديث دوري للطلبات (polling fallback)');
      fetchOrders(storeId, false);
    }, 10000);

    toast({
      title: "وضع التحديث الدوري 🔄",
      description: "سيتم تحديث الطلبات كل 10 ثوان",
    });
  };

  // باقي المكونات والوظائف (نفس الكود الأصلي)
  const handleLogout = () => {
    localStorage.removeItem("currentStoreId");
    navigate("/store-login");
  };

  const handleOrderClick = (order: Order) => {
    setSelectedOrder(order);
    setDialogOpen(true);
  };

  const filteredOrders = orders.filter((order) => {
    if (statusFilter === "all") return true;
    return order.order_status === statusFilter;
  });

  const getStatusBadge = (status: string) => {
    const statusConfig = {
      pending: { color: "bg-yellow-100 text-yellow-800", text: "في الانتظار", icon: Clock },
      confirmed: { color: "bg-blue-100 text-blue-800", text: "مؤكد", icon: CheckCircle },
      in_delivery: { color: "bg-purple-100 text-purple-800", text: "في التوصيل", icon: Package },
      delivered: { color: "bg-green-100 text-green-800", text: "تم التسليم", icon: CheckCircle },
      returned: { color: "bg-orange-100 text-orange-800", text: "مرتجع", icon: RefreshCw },
      customer_rejected: { color: "bg-red-100 text-red-800", text: "رفض الزبون", icon: UserX },
    };

    const config = statusConfig[status as keyof typeof statusConfig] || {
      color: "bg-gray-100 text-gray-800",
      text: status || "غير محدد",
      icon: Info
    };

    const IconComponent = config.icon;

    return (
      <Badge className={`${config.color} flex items-center gap-1`}>
        <IconComponent className="h-3 w-3" />
        <ArabicText text={config.text} />
      </Badge>
    );
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center">
        <div className="text-center">
          <Loader2 className="h-8 w-8 animate-spin mx-auto mb-4" />
          <p className="text-gray-600">جاري تحميل لوحة تحكم المتجر...</p>
        </div>
      </div>
    );
  }

  if (!store) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center">
        <Card className="w-full max-w-md">
          <CardContent className="text-center p-6">
            <XCircle className="h-12 w-12 text-red-500 mx-auto mb-4" />
            <h2 className="text-xl font-semibold mb-2">خطأ في تحميل البيانات</h2>
            <p className="text-gray-600 mb-4">تعذر العثور على بيانات المتجر</p>
            <Button onClick={() => navigate("/store-login")}>
              العودة لتسجيل الدخول
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <ErrorBoundary>
      <div className="min-h-screen bg-gray-50">
        {/* Header */}
        <div className="bg-white shadow-sm border-b">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="flex justify-between items-center py-4">
              <div className="flex items-center space-x-4 rtl:space-x-reverse">
                <h1 className="text-2xl font-bold text-gray-900">
                  <ArabicText text={`لوحة تحكم ${store.store_name}`} />
                </h1>
                <div className="flex items-center gap-2">
                  {isRealtimeConnected ? (
                    <Badge className="bg-green-100 text-green-800 flex items-center gap-1">
                      <Wifi className="h-3 w-3" />
                      <ArabicText text="متصل" />
                    </Badge>
                  ) : (
                    <Badge className="bg-red-100 text-red-800 flex items-center gap-1">
                      <WifiOff className="h-3 w-3" />
                      <ArabicText text="غير متصل" />
                    </Badge>
                  )}
                </div>
              </div>
              
              <div className="flex items-center space-x-4 rtl:space-x-reverse">
                <LanguageToggle />
                <ThemeToggle />
                <Button
                  variant="outline"
                  onClick={() => fetchOrders(store.id)}
                  size="sm"
                >
                  <RefreshCw className="h-4 w-4 ml-2" />
                  <ArabicText text="تحديث" />
                </Button>
                <Button
                  variant="destructive"
                  onClick={handleLogout}
                  size="sm"
                >
                  <LogOut className="h-4 w-4 ml-2" />
                  <ArabicText text="تسجيل الخروج" />
                </Button>
              </div>
            </div>
          </div>
        </div>

        {/* Real-time Status & Errors */}
        {realtimeErrors.length > 0 && (
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-2">
            <div className="bg-red-50 border border-red-200 rounded-md p-3">
              <div className="flex items-center">
                <AlertTriangle className="h-4 w-4 text-red-500 ml-2" />
                <span className="text-red-800 font-medium">مشاكل في الاتصال المباشر:</span>
              </div>
              <ul className="mt-2 text-sm text-red-700">
                {realtimeErrors.map((error, index) => (
                  <li key={index}>• {error}</li>
                ))}
              </ul>
            </div>
          </div>
        )}

        {/* Main Content */}
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
          {/* Stats Cards */}
          <div className="grid grid-cols-1 md:grid-cols-4 gap-6 mb-6">
            <Card>
              <CardContent className="p-6">
                <div className="flex items-center">
                  <Package className="h-8 w-8 text-blue-600" />
                  <div className="ml-4 rtl:mr-4">
                    <p className="text-sm font-medium text-gray-600">
                      <ArabicText text="إجمالي الطلبات" />
                    </p>
                    <p className="text-2xl font-bold text-gray-900">{orders.length}</p>
                  </div>
                </div>
              </CardContent>
            </Card>
            
            <Card>
              <CardContent className="p-6">
                <div className="flex items-center">
                  <Clock className="h-8 w-8 text-yellow-600" />
                  <div className="ml-4 rtl:mr-4">
                    <p className="text-sm font-medium text-gray-600">
                      <ArabicText text="في الانتظار" />
                    </p>
                    <p className="text-2xl font-bold text-gray-900">
                      {orders.filter(o => o.order_status === 'pending').length}
                    </p>
                  </div>
                </div>
              </CardContent>
            </Card>
            
            <Card>
              <CardContent className="p-6">
                <div className="flex items-center">
                  <CheckCircle className="h-8 w-8 text-green-600" />
                  <div className="ml-4 rtl:mr-4">
                    <p className="text-sm font-medium text-gray-600">
                      <ArabicText text="تم التسليم" />
                    </p>
                    <p className="text-2xl font-bold text-gray-900">
                      {orders.filter(o => o.order_status === 'delivered').length}
                    </p>
                  </div>
                </div>
              </CardContent>
            </Card>
            
            <Card>
              <CardContent className="p-6">
                <div className="flex items-center">
                  <RefreshCw className="h-8 w-8 text-orange-600" />
                  <div className="ml-4 rtl:mr-4">
                    <p className="text-sm font-medium text-gray-600">
                      <ArabicText text="مرتجع" />
                    </p>
                    <p className="text-2xl font-bold text-gray-900">
                      {orders.filter(o => o.order_status === 'returned').length}
                    </p>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Orders Section */}
          <Card>
            <CardHeader>
              <div className="flex justify-between items-center">
                <div>
                  <CardTitle><ArabicText text="الطلبات" /></CardTitle>
                  <CardDescription>
                    <ArabicText text="قائمة بجميع الطلبات المعينة لهذا المتجر" />
                  </CardDescription>
                </div>
                <Select value={statusFilter} onValueChange={setStatusFilter}>
                  <SelectTrigger className="w-40">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">جميع الطلبات</SelectItem>
                    <SelectItem value="pending">في الانتظار</SelectItem>
                    <SelectItem value="confirmed">مؤكد</SelectItem>
                    <SelectItem value="in_delivery">في التوصيل</SelectItem>
                    <SelectItem value="delivered">تم التسليم</SelectItem>
                    <SelectItem value="returned">مرتجع</SelectItem>
                    <SelectItem value="customer_rejected">رفض الزبون</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </CardHeader>
            <CardContent>
              {filteredOrders.length === 0 ? (
                <div className="text-center py-8">
                  <Package className="h-12 w-12 text-gray-400 mx-auto mb-4" />
                  <h3 className="text-lg font-medium text-gray-900 mb-2">
                    <ArabicText text="لا توجد طلبات" />
                  </h3>
                  <p className="text-gray-600">
                    <ArabicText text="لم يتم تعيين أي طلبات لهذا المتجر بعد" />
                  </p>
                </div>
              ) : (
                <div className="space-y-4">
                  {filteredOrders.map((order) => (
                    <EnhancedOrderCard
                      key={order.order_id}
                      order={order}
                      onOrderClick={handleOrderClick}
                      showStoreInfo={false}
                    />
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        {/* Order Details Dialog */}
        <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
          <DialogContent className="max-w-2xl max-h-[80vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>
                <ArabicText text="تفاصيل الطلب" />
              </DialogTitle>
            </DialogHeader>
            {selectedOrder && (
              <OrderDetails 
                order={selectedOrder} 
                showCustomerInfo={true}
                showStoreActions={true}
              />
            )}
          </DialogContent>
        </Dialog>

        {/* Return Reason Dialog */}
        <ReturnReasonDialog
          open={returnDialogOpen}
          onOpenChange={setReturnDialogOpen}
          order={orderToReturn}
          onReturnComplete={(orderId) => {
            setReturnDialogOpen(false);
            setOrderToReturn(null);
            if (store) {
              fetchOrders(store.id, false);
            }
          }}
        />
      </div>
    </ErrorBoundary>
  );
}
