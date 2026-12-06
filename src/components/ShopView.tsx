import React, { useEffect, useMemo, useRef, useState } from 'react';
import { addDoc, collection, deleteDoc, doc, onSnapshot, serverTimestamp } from 'firebase/firestore';
import {
  CheckCircle2,
  Clock,
  Copy,
  CreditCard,
  MapPin,
  Minus,
  Package,
  Plus,
  QrCode,
  RefreshCw,
  Search,
  ShoppingBag,
  ShoppingCart,
  Trash2,
  Upload,
  Wallet,
  X,
} from 'lucide-react';
import { useFirebase } from '../contexts/FirebaseContext';
import {
  AREAS_LIST,
  HUB_IMAGES,
  SHOP_CATEGORIES,
  SHOP_IMAGE_PRESETS,
  SHOWCASE_SHOP_PRODUCTS,
  formatVND,
} from '../data/hubAssets';
import {
  BLUEPRINT_LIMITS,
  OperationType,
  db,
  handleFirestoreError,
  sanitizeText,
  uploadImageToStorage,
} from '../firebase';
import {
  AdminSettings,
  PaymentGateway,
  ShopCategory,
  ShopCondition,
  ShopOrder,
  ShopProduct,
  WalletTopUpOrder,
} from '../types/football';
import { ResilientImage } from './ResilientImage';

interface ShopViewProps {
  products: ShopProduct[];
  orders: ShopOrder[];
  settings: AdminSettings;
  payosConfigured: boolean;
  onOpenWallet: () => void;
  onOpenTopup: () => void;
  onRequireAuth: () => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

interface CartEntry {
  product: ShopProduct;
  quantity: number;
}

interface ShopSandboxPayment {
  id: string;
  gateway: 'vnpay_sandbox' | 'momo_sandbox';
  grossAmount: number;
  externalOrderCode: string;
}

export const ShopView: React.FC<ShopViewProps> = ({
  products,
  orders,
  settings,
  payosConfigured,
  onOpenWallet,
  onOpenTopup,
  onRequireAuth,
  onNotify,
}) => {
  const { user, profile, wallet, isAdminUser, isAccountVerified, getIdToken, refreshProfileFromServer } = useFirebase();

  const [activeTab, setActiveTab] = useState<'catalog' | 'orders'>('catalog');
  const [selectedCategory, setSelectedCategory] = useState<ShopCategory | ''>('');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedProduct, setSelectedProduct] = useState<ShopProduct | null>(null);

  // Cart & Checkout Drawer
  const [cart, setCart] = useState<CartEntry[]>([]);
  const [cartOpen, setCartOpen] = useState(false);
  const [buyerPhone, setBuyerPhone] = useState(profile?.phone || '');
  const [shippingAddress, setShippingAddress] = useState('');
  const [gateway, setGateway] = useState<PaymentGateway>('wallet');
  const [checkingOut, setCheckingOut] = useState(false);
  const [activePayosOrder, setActivePayosOrder] = useState<WalletTopUpOrder | null>(null);
  const [sandboxPayment, setSandboxPayment] = useState<ShopSandboxPayment | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [checkingStatus, setCheckingStatus] = useState(false);
  const [copiedText, setCopiedText] = useState<string | null>(null);
  const handledPayosOrderRef = useRef<number | null>(null);

  // Seller Post Product Modal
  const [sellModalOpen, setSellModalOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<ShopCategory>('Giày đá bóng');
  const [condition, setCondition] = useState<ShopCondition>('Mới 100%');
  const [price, setPrice] = useState(350000);
  const [stock, setStock] = useState(5);
  const [area, setArea] = useState(profile?.district || AREAS_LIST[0]);
  const [imageUrl, setImageUrl] = useState(HUB_IMAGES.marketBoots);
  const [description, setDescription] = useState('');
  const [uploadingImage, setUploadingImage] = useState(false);
  const [savingProduct, setSavingProduct] = useState(false);
  const [updatingOrderId, setUpdatingOrderId] = useState<string | null>(null);
  const [confirmDeleteProductId, setConfirmDeleteProductId] = useState<string | null>(null);
  const [deletingProductId, setDeletingProductId] = useState<string | null>(null);

  const isShowcaseMode = products.length === 0;
  const displayProducts = isShowcaseMode ? SHOWCASE_SHOP_PRODUCTS : products;

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return displayProducts.filter((p) => {
      if (selectedCategory && p.category !== selectedCategory) return false;
      if (q) {
        const hay = `${p.title} ${p.category} ${p.sellerName} ${p.area} ${p.description}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [displayProducts, selectedCategory, searchQuery]);

  const walletBalance = wallet?.availableBalance ?? profile?.walletBalance ?? 0;
  const cartTotalQty = cart.reduce((sum, item) => sum + item.quantity, 0);
  const cartSubtotal = cart.reduce((sum, item) => sum + item.product.price * item.quantity, 0);

  const addToCart = (product: ShopProduct) => {
    if (product.id.startsWith('showcase-')) {
      onNotify(
        'Đây là sản phẩm mẫu minh họa. Hãy đăng nhập và bấm "Đăng bán sản phẩm" để đăng mặt hàng thật giao dịch qua Ví.',
        true
      );
      return;
    }
    if (product.stock <= 0) {
      onNotify('Sản phẩm này hiện đã hết hàng.', true);
      return;
    }
    if (user && product.sellerUid === user.uid) {
      onNotify('Bạn không thể tự mua sản phẩm do chính mình đăng bán.', true);
      return;
    }
    setCart((prev) => {
      const existing = prev.find((c) => c.product.id === product.id);
      if (existing) {
        const nextQty = Math.min(product.stock, existing.quantity + 1);
        return prev.map((c) =>
          c.product.id === product.id ? { ...c, quantity: nextQty } : c
        );
      }
      return [...prev, { product, quantity: 1 }];
    });
    setCartOpen(true);
  };

  const updateCartQty = (productId: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((c) => {
          if (c.product.id !== productId) return c;
          const next = Math.min(c.product.stock, c.quantity + delta);
          return { ...c, quantity: next };
        })
        .filter((c) => c.quantity > 0)
    );
  };

  useEffect(() => {
    if (!activePayosOrder || activePayosOrder.status !== 'PENDING') return;
    const updateCountdown = () => {
      setSecondsLeft(Math.max(0, activePayosOrder.expiredAt - Math.floor(Date.now() / 1000)));
    };
    updateCountdown();
    const timer = setInterval(updateCountdown, 1000);
    return () => clearInterval(timer);
  }, [activePayosOrder]);

  useEffect(() => {
    if (!activePayosOrder || activePayosOrder.status !== 'PENDING') return;
    const orderCode = activePayosOrder.orderCode;
    let isUnmounted = false;

    const completePaidShopOrder = async () => {
      if (isUnmounted || handledPayosOrderRef.current === orderCode) return;
      handledPayosOrderRef.current = orderCode;
      setCart([]);
      setCartOpen(false);
      setActivePayosOrder(null);
      await refreshProfileFromServer();
      if (!isUnmounted) {
        onNotify(`Thanh toán đơn Shop thành công qua PayOS VietQR (#${orderCode})!`);
        setActiveTab('orders');
      }
    };

    const unsubRealtime = onSnapshot(
      doc(db, 'wallet_orders', String(orderCode)),
      (snap) => {
        if (isUnmounted || !snap.exists()) return;
        const data = snap.data() as Partial<WalletTopUpOrder>;
        if (data.status === 'PAID') {
          void completePaidShopOrder();
        } else if (data.status === 'CANCELLED' || data.status === 'EXPIRED') {
          setActivePayosOrder((prev) => (prev ? { ...prev, ...data, status: data.status! } : prev));
        }
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.GET, `wallet_orders/${orderCode}`);
        } catch {
          // Keep HTTP polling active if realtime listener encounters transient issue
        }
      }
    );

    const poll = setInterval(async () => {
      try {
        const token = await getIdToken();
        if (!token) return;
        const res = await fetch(`/api/wallet/orders/${orderCode}/status`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok) return;
        const data = (await res.json()) as { order?: WalletTopUpOrder };
        if (data.order && !isUnmounted) {
          if (data.order.status === 'PAID') {
            await completePaidShopOrder();
          } else {
            setActivePayosOrder(data.order);
          }
        }
      } catch {
        // Ignore transient polling errors
      }
    }, 3500);

    return () => {
      isUnmounted = true;
      unsubRealtime();
      clearInterval(poll);
    };
  }, [activePayosOrder?.orderCode, activePayosOrder?.status, getIdToken, onNotify, refreshProfileFromServer]);

  const handleCheckout = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      onRequireAuth();
      return;
    }
    if (cart.length === 0) return;
    if (gateway === 'wallet' && walletBalance < cartSubtotal) {
      onNotify('Số dư ví hiện tại không đủ. Bạn có thể nạp ví hoặc chọn PayOS VietQR.', true);
      return;
    }

    setCheckingOut(true);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('Vui lòng đăng nhập lại.');
      const res = await fetch('/api/shop/checkout', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          gateway,
          buyerPhone: (buyerPhone || profile?.phone || '').trim(),
          shippingAddress: shippingAddress.trim(),
          items: cart.map((c) => ({
            productId: c.product.id,
            quantity: c.quantity,
          })),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Thanh toán thất bại.');

      if (gateway === 'payos_vietqr' && data.order) {
        handledPayosOrderRef.current = null;
        setActivePayosOrder(data.order as WalletTopUpOrder);
        return;
      }
      if (data.isSandbox && data.payment) {
        setSandboxPayment(data.payment as ShopSandboxPayment);
        return;
      }

      setCart([]);
      setCartOpen(false);
      await refreshProfileFromServer();
      onNotify(`Đặt hàng thành công (#${data.orderCode})! Số dư ví đã được cập nhật.`);
      setActiveTab('orders');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể thanh toán đơn hàng.', true);
    } finally {
      setCheckingOut(false);
    }
  };

  const handleCheckPayOSStatus = async () => {
    if (!activePayosOrder) return;
    setCheckingStatus(true);
    try {
      const token = await getIdToken();
      if (!token) return;
      const res = await fetch(`/api/wallet/orders/${activePayosOrder.orderCode}/status`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = (await res.json()) as { order?: WalletTopUpOrder; error?: string };
      if (!res.ok) throw new Error(data.error || 'Không thể kiểm tra đơn PayOS.');
      if (data.order) {
        setActivePayosOrder(data.order);
        if (data.order.status === 'PAID') {
          if (handledPayosOrderRef.current !== data.order.orderCode) {
            handledPayosOrderRef.current = data.order.orderCode;
            setCart([]);
            setCartOpen(false);
            setActivePayosOrder(null);
            await refreshProfileFromServer();
            onNotify(`Thanh toán đơn Shop thành công qua PayOS VietQR (#${data.order.orderCode})!`);
            setActiveTab('orders');
          }
        } else {
          onNotify('Chưa nhận được xác nhận chuyển khoản. Vui lòng đợi vài giây rồi thử lại.', true);
        }
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi kiểm tra trạng thái.', true);
    } finally {
      setCheckingStatus(false);
    }
  };

  const handleCancelPayOS = async () => {
    if (!activePayosOrder) return;
    try {
      const token = await getIdToken();
      if (token) {
        await fetch(`/api/wallet/orders/${activePayosOrder.orderCode}/cancel`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        });
      }
      setActivePayosOrder(null);
    } catch {
      setActivePayosOrder(null);
    }
  };

  const handleSandboxConfirm = async (outcome: 'success' | 'failed') => {
    if (!sandboxPayment) return;
    setCheckingOut(true);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('Vui lòng đăng nhập lại.');
      const res = await fetch(`/api/payments/sandbox/${sandboxPayment.id}/confirm`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ outcome }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Không thể xác nhận callback Sandbox.');

      setSandboxPayment(null);
      if (outcome === 'success') {
        setCart([]);
        setCartOpen(false);
        await refreshProfileFromServer();
        onNotify(`[Sandbox] Đã thanh toán thành công đơn hàng Shop (#${data.orderCode || sandboxPayment.externalOrderCode}).`);
        setActiveTab('orders');
      } else {
        onNotify('Giao dịch Sandbox đã đánh dấu Thất bại.', true);
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi xác nhận Sandbox.', true);
    } finally {
      setCheckingOut(false);
    }
  };

  const handleUploadProductImage = async (file: File) => {
    if (!user) return;
    setUploadingImage(true);
    try {
      const url = await uploadImageToStorage('shop', user.uid, file);
      setImageUrl(url);
      onNotify('Đã tải ảnh sản phẩm lên Storage.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể tải ảnh.', true);
    } finally {
      setUploadingImage(false);
    }
  };

  const handleCreateProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      onRequireAuth();
      return;
    }
    if (!isAccountVerified) {
      onNotify('Vui lòng xác minh email trong Hồ sơ cá nhân trước khi đăng bán sản phẩm.', true);
      return;
    }
    if (title.trim().length < 2) {
      onNotify('Tên sản phẩm cần ít nhất 2 ký tự.', true);
      return;
    }
    setSavingProduct(true);
    try {
      await addDoc(collection(db, 'shop_products'), {
        title: sanitizeText(title, BLUEPRINT_LIMITS.shopTitleMax),
        category,
        condition,
        price: Math.max(0, Math.round(Number(price))),
        stock: Math.max(1, Math.min(10000, Math.round(Number(stock)))),
        imageUrl: imageUrl || HUB_IMAGES.marketBoots,
        description: sanitizeText(description, BLUEPRINT_LIMITS.shopDescMax, ''),
        area: sanitizeText(area, BLUEPRINT_LIMITS.areaMax),
        sellerUid: user.uid,
        sellerName: sanitizeText(profile?.displayName || user.displayName || 'Cầu thủ', 80),
        soldCount: 0,
        isPublic: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setTitle('');
      setDescription('');
      setSellModalOpen(false);
      onNotify('Đã đăng bán sản phẩm lên Chợ Bóng Đá!');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể đăng sản phẩm.', true);
    } finally {
      setSavingProduct(false);
    }
  };

  const handleDeleteProduct = async (product: ShopProduct) => {
    if (!user || product.id.startsWith('showcase-')) return;
    const isSeller = product.sellerUid === user.uid;
    if (!isSeller && !isAdminUser) return;

    setDeletingProductId(product.id);
    try {
      if (isAdminUser && !isSeller) {
        const token = await getIdToken();
        if (!token) throw new Error('Vui lòng đăng nhập lại.');
        const res = await fetch(`/api/admin/shop/products/${product.id}`, {
          method: 'DELETE',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({}),
        });
        const json = (await res.json()) as { error?: string; code?: string };
        if (!res.ok) {
          if (res.status === 503 && json.code === 'FIRESTORE_IAM_REQUIRED') {
            await deleteDoc(doc(db, 'shop_products', product.id));
          } else {
            throw new Error(json.error || 'Không thể xóa mặt hàng.');
          }
        }
        onNotify(`Admin đã xóa mặt hàng "${product.title}" khỏi gian hàng.`);
      } else {
        await deleteDoc(doc(db, 'shop_products', product.id));
        onNotify('Đã gỡ sản phẩm khỏi gian hàng.');
      }
      setConfirmDeleteProductId(null);
      if (selectedProduct?.id === product.id) {
        setSelectedProduct(null);
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể xóa sản phẩm.', true);
    } finally {
      setDeletingProductId(null);
    }
  };

  const handleUpdateOrderStatus = async (orderId: string, status: 'shipping' | 'completed') => {
    setUpdatingOrderId(orderId);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('Vui lòng đăng nhập lại.');
      const res = await fetch(`/api/shop/orders/${orderId}/status`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ status }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Không thể cập nhật đơn hàng.');
      onNotify(
        status === 'shipping'
          ? 'Đã chuyển trạng thái đơn hàng sang Đang giao.'
          : 'Đã xác nhận hoàn tất đơn hàng.'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi cập nhật đơn.', true);
    } finally {
      setUpdatingOrderId(null);
    }
  };

  const buyerOrders = orders.filter((o) => user && o.buyerUid === user.uid);
  const sellerOrders = orders.filter((o) => user && o.sellerUid === user.uid);

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-8">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-6">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-emerald-700">
            Gian hàng cộng đồng & Dịch vụ sân bóng
          </p>
          <h1 className="text-3xl font-extrabold text-zinc-950 tracking-tight mt-1">
            Shop bóng đá Football Match Hub
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Mua bán giày đinh, áo đấu, găng tay thủ môn, đồ cũ và đặt dịch vụ quay highlight trận đấu bằng Ví nội bộ.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex bg-white border border-slate-200 rounded-lg p-1">
            <button
              type="button"
              onClick={() => setActiveTab('catalog')}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                activeTab === 'catalog'
                  ? 'bg-zinc-950 text-white'
                  : 'text-slate-700 hover:text-zinc-950'
              }`}
            >
              Gian hàng ({filteredProducts.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('orders')}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                activeTab === 'orders'
                  ? 'bg-zinc-950 text-white'
                  : 'text-slate-700 hover:text-zinc-950'
              }`}
            >
              Đơn hàng ({orders.length})
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              if (!user) {
                onRequireAuth();
                return;
              }
              setSellModalOpen(true);
            }}
            className="px-4 py-2.5 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Đăng bán sản phẩm
          </button>

          <button
            type="button"
            onClick={() => setCartOpen(true)}
            className="px-4 py-2.5 bg-zinc-950 hover:bg-zinc-800 text-white text-xs font-bold rounded-lg inline-flex items-center gap-2 cursor-pointer tabular-nums"
          >
            <ShoppingCart className="w-4 h-4 text-emerald-400" />
            Giỏ hàng ({cartTotalQty})
          </button>
        </div>
      </div>

      {activeTab === 'catalog' && (
        <div className="space-y-6">
          {isShowcaseMode && (
            <div className="p-4 bg-slate-100 border border-slate-200 rounded-xl flex flex-wrap items-center justify-between gap-3 text-xs text-slate-700">
              <span>
                Đang hiển thị danh mục mẫu tham khảo. Hãy nhấn <strong>Đăng bán sản phẩm</strong> để đăng mặt hàng thật và thanh toán trực tiếp qua Ví điện tử.
              </span>
              <button
                type="button"
                onClick={onOpenWallet}
                className="font-bold text-emerald-700 hover:underline inline-flex items-center gap-1"
              >
                <Wallet className="w-3.5 h-3.5" />
                Kiểm tra Ví ({formatVND(walletBalance)})
              </button>
            </div>
          )}

          {/* Filter & Search Bar */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-4">
            <div className="flex flex-wrap items-center gap-3">
              <div className="relative flex-1 min-w-[240px]">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Tìm giày TF, áo đấu, găng thủ môn, quay phim highlight..."
                  className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-700"
                />
              </div>
              <div className="text-xs text-slate-600 tabular-nums">
                Số dư Ví:{' '}
                <strong className="text-emerald-700">{formatVND(walletBalance)}</strong>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setSelectedCategory('')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
                  selectedCategory === ''
                    ? 'bg-zinc-950 text-white border-zinc-950'
                    : 'bg-white text-slate-700 border-slate-200 hover:border-emerald-700'
                }`}
              >
                Tất cả danh mục
              </button>
              {SHOP_CATEGORIES.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setSelectedCategory(cat)}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
                    selectedCategory === cat
                      ? 'bg-emerald-700 text-white border-emerald-700'
                      : 'bg-white text-slate-700 border-slate-200 hover:border-emerald-700'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>

          {/* Uniform 4:3 Retail Product Grid */}
          {filteredProducts.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-12 text-center space-y-2">
              <ShoppingBag className="w-10 h-10 text-slate-300 mx-auto" />
              <p className="text-base font-bold text-zinc-950">Không tìm thấy sản phẩm phù hợp</p>
              <p className="text-sm text-slate-500">
                Thử chọn danh mục khác hoặc tự đăng bán sản phẩm đầu tiên của bạn.
              </p>
            </div>
          ) : (
            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-6">
              {filteredProducts.map((product) => (
                <div
                  key={product.id}
                  className="bg-white border border-slate-200 hover:border-emerald-700 rounded-xl overflow-hidden flex flex-col transition-colors"
                >
                  <div
                    onClick={() => setSelectedProduct(product)}
                    className="aspect-[4/3] bg-zinc-900 relative overflow-hidden cursor-pointer"
                  >
                    <ResilientImage
                      src={product.imageUrl || HUB_IMAGES.marketBoots}
                      alt={product.title}
                      className="w-full h-full object-cover hover:scale-105 transition-transform duration-300"
                    />
                    <div className="absolute top-2.5 left-2.5 bg-zinc-950/90 text-white text-[11px] font-bold px-2 py-0.5 rounded">
                      {product.condition}
                    </div>
                  </div>

                  <div className="p-4 flex-1 flex flex-col justify-between space-y-3">
                    <div className="space-y-1.5">
                      <p className="text-[11px] font-semibold text-emerald-700 truncate">
                        {product.category} · {product.sellerName}
                      </p>
                      <h3
                        onClick={() => setSelectedProduct(product)}
                        className="text-sm font-bold text-zinc-950 line-clamp-2 leading-snug cursor-pointer hover:text-emerald-700"
                      >
                        {product.title}
                      </h3>
                      <p className="text-xs text-slate-500 flex items-center gap-1 truncate">
                        <MapPin className="w-3 h-3 text-slate-400 shrink-0" />
                        {product.area} · Còn {product.stock}
                      </p>
                    </div>

                    <div className="pt-3 border-t border-slate-100 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-base font-extrabold text-zinc-950 tabular-nums">
                          {formatVND(product.price)}
                        </span>
                        <button
                          type="button"
                          disabled={product.stock <= 0}
                          onClick={() => addToCart(product)}
                          className="px-3 py-1.5 bg-zinc-950 hover:bg-emerald-700 disabled:bg-slate-300 text-white text-xs font-semibold rounded-lg transition-colors cursor-pointer"
                        >
                          {product.stock <= 0 ? 'Hết hàng' : '+ Thêm giỏ'}
                        </button>
                      </div>
                      {isAdminUser && !product.id.startsWith('showcase-') && (
                        <div className="flex items-center justify-end gap-1.5 pt-1">
                          {confirmDeleteProductId === product.id ? (
                            <>
                              <button
                                type="button"
                                disabled={deletingProductId === product.id}
                                onClick={() => void handleDeleteProduct(product)}
                                className="px-2.5 py-1 bg-red-700 hover:bg-red-800 text-white text-[11px] font-bold rounded-md cursor-pointer"
                              >
                                {deletingProductId === product.id ? 'Đang xóa...' : 'Xác nhận xóa'}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteProductId(null)}
                                className="px-2 py-1 border border-slate-300 text-slate-700 text-[11px] font-semibold rounded-md cursor-pointer"
                              >
                                Hủy
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteProductId(product.id)}
                              className="px-2.5 py-1 border border-red-200 text-red-700 hover:bg-red-50 text-[11px] font-semibold rounded-md inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" />
                              Xóa mặt hàng (Admin)
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {activeTab === 'orders' && (
        <div className="space-y-8">
          {!user ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center space-y-3">
              <Package className="w-10 h-10 text-emerald-700 mx-auto" />
              <p className="text-base font-bold text-zinc-950">Đăng nhập để theo dõi đơn hàng Shop</p>
              <button
                type="button"
                onClick={onRequireAuth}
                className="px-5 py-2.5 bg-emerald-700 text-white text-xs font-bold rounded-lg"
              >
                Đăng nhập ngay
              </button>
            </div>
          ) : (
            <div className="grid lg:grid-cols-2 gap-6">
              {/* Buyer Orders */}
              <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
                  <h2 className="text-base font-extrabold text-zinc-950">
                    Đơn hàng tôi đã mua ({buyerOrders.length})
                  </h2>
                </div>
                {buyerOrders.length === 0 ? (
                  <div className="p-8 text-center text-sm text-slate-500">
                    Bạn chưa đặt mua sản phẩm nào.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {buyerOrders.map((ord) => (
                      <div key={ord.id} className="p-4 space-y-2 text-xs">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <span className="font-mono font-bold text-emerald-700">#{ord.orderCode}</span>
                            <p className="text-sm font-bold text-zinc-950 mt-0.5">
                              {ord.quantity}x {ord.productTitle}
                            </p>
                            <p className="text-slate-500 mt-0.5">
                              Người bán: {ord.sellerName} · {ord.createdAtFormatted}
                            </p>
                          </div>
                          <div className="text-right shrink-0">
                            <p className="text-sm font-extrabold text-zinc-950 tabular-nums">
                              {formatVND(ord.totalAmount)}
                            </p>
                            <span className="inline-block mt-1 px-2 py-0.5 rounded bg-slate-100 text-slate-800 font-bold uppercase text-[10px]">
                              {ord.status === 'paid'
                                ? 'Đã thanh toán'
                                : ord.status === 'shipping'
                                ? 'Đang giao'
                                : ord.status === 'completed'
                                ? 'Hoàn tất'
                                : 'Đã hủy'}
                            </span>
                          </div>
                        </div>
                        {ord.status === 'shipping' && (
                          <button
                            type="button"
                            disabled={updatingOrderId === ord.id}
                            onClick={() => void handleUpdateOrderStatus(ord.id, 'completed')}
                            className="px-3 py-1.5 bg-emerald-700 text-white font-semibold rounded-lg inline-flex items-center gap-1"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Xác nhận đã nhận hàng
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Seller Orders */}
              <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
                  <h2 className="text-base font-extrabold text-zinc-950">
                    Đơn khách đặt từ tôi ({sellerOrders.length})
                  </h2>
                </div>
                {sellerOrders.length === 0 ? (
                  <div className="p-8 text-center text-sm text-slate-500">
                    Chưa có đơn hàng mới cho các sản phẩm bạn đăng.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {sellerOrders.map((ord) => (
                      <div key={ord.id} className="p-4 space-y-2 text-xs">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <span className="font-mono font-bold text-zinc-950">#{ord.orderCode}</span>
                            <p className="text-sm font-bold text-zinc-950 mt-0.5">
                              {ord.quantity}x {ord.productTitle}
                            </p>
                            <p className="text-slate-600 mt-0.5">
                              Khách: {ord.buyerName} ({ord.buyerPhone})
                            </p>
                            <p className="text-slate-500">Địa chỉ: {ord.shippingAddress}</p>
                          </div>
                          <div className="text-right shrink-0">
                            <p className="text-sm font-extrabold text-emerald-700 tabular-nums">
                              +{formatVND(ord.netSellerAmount)}
                            </p>
                            <span className="inline-block mt-1 px-2 py-0.5 rounded bg-slate-100 text-slate-800 font-bold uppercase text-[10px]">
                              {ord.status}
                            </span>
                          </div>
                        </div>
                        {ord.status === 'paid' && (
                          <button
                            type="button"
                            disabled={updatingOrderId === ord.id}
                            onClick={() => void handleUpdateOrderStatus(ord.id, 'shipping')}
                            className="px-3 py-1.5 bg-zinc-950 hover:bg-emerald-700 text-white font-semibold rounded-lg"
                          >
                            Xác nhận đang giao hàng
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Product Detail Modal */}
      {selectedProduct && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl max-w-xl w-full overflow-hidden border border-slate-200 shadow-2xl">
            <div className="relative aspect-[16/10] bg-zinc-900">
              <ResilientImage
                src={selectedProduct.imageUrl || HUB_IMAGES.marketBoots}
                alt={selectedProduct.title}
                className="w-full h-full object-cover"
              />
              <button
                type="button"
                onClick={() => setSelectedProduct(null)}
                className="absolute top-3 right-3 p-2 bg-black/70 text-white rounded-lg"
                aria-label="Đóng chi tiết sản phẩm"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-6 space-y-4">
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-emerald-700">
                  {selectedProduct.category} · {selectedProduct.condition}
                </p>
                <h2 className="text-xl font-extrabold text-zinc-950 mt-1">
                  {selectedProduct.title}
                </h2>
                <p className="text-2xl font-black text-emerald-700 mt-2 tabular-nums">
                  {formatVND(selectedProduct.price)}
                </p>
              </div>
              <p className="text-sm text-slate-600 leading-relaxed">
                {selectedProduct.description || 'Sản phẩm chính hãng cộng đồng Football Match Hub.'}
              </p>
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 text-xs text-slate-700 space-y-1 tabular-nums">
                <p>
                  <strong>Người bán:</strong> {selectedProduct.sellerName}
                </p>
                <p>
                  <strong>Khu vực:</strong> {selectedProduct.area}
                </p>
                <p>
                  <strong>Tồn kho:</strong> {selectedProduct.stock} · <strong>Đã bán:</strong>{' '}
                  {selectedProduct.soldCount}
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                {user &&
                (selectedProduct.sellerUid === user.uid || isAdminUser) &&
                !selectedProduct.id.startsWith('showcase-') ? (
                  confirmDeleteProductId === selectedProduct.id ? (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={deletingProductId === selectedProduct.id}
                        onClick={() => void handleDeleteProduct(selectedProduct)}
                        className="px-3.5 py-2 bg-red-700 hover:bg-red-800 text-white text-xs font-bold rounded-lg cursor-pointer"
                      >
                        {deletingProductId === selectedProduct.id ? 'Đang xóa...' : 'Xác nhận xóa'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteProductId(null)}
                        className="px-3 py-2 border border-slate-300 text-slate-700 text-xs font-semibold rounded-lg cursor-pointer"
                      >
                        Hủy
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteProductId(selectedProduct.id)}
                      className="px-4 py-2.5 border border-red-300 text-red-700 hover:bg-red-50 text-xs font-bold rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                      {selectedProduct.sellerUid === user.uid
                        ? 'Gỡ sản phẩm'
                        : 'Xóa mặt hàng (Admin)'}
                    </button>
                  )
                ) : (
                  <span className="text-xs text-slate-500">Thanh toán an toàn qua Ví nội bộ</span>
                )}
                <button
                  type="button"
                  disabled={selectedProduct.stock <= 0}
                  onClick={() => {
                    addToCart(selectedProduct);
                    setSelectedProduct(null);
                  }}
                  className="px-5 py-2.5 bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-300 text-white text-xs font-bold rounded-lg"
                >
                  Thêm vào giỏ hàng
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Slide-Over Cart Drawer */}
      {cartOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex justify-end">
          <div className="bg-white w-full max-w-md h-full flex flex-col shadow-2xl border-l border-slate-200">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ShoppingCart className="w-5 h-5 text-emerald-700" />
                <h2 className="text-base font-extrabold text-zinc-950">
                  Giỏ hàng ({cartTotalQty})
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setCartOpen(false)}
                className="p-1.5 text-slate-500 hover:text-zinc-950"
                aria-label="Đóng giỏ hàng"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-4">
              {cart.length === 0 ? (
                <div className="text-center py-12 space-y-2">
                  <ShoppingBag className="w-10 h-10 text-slate-300 mx-auto" />
                  <p className="text-sm font-semibold text-slate-600">Giỏ hàng của bạn đang trống</p>
                </div>
              ) : (
                cart.map((item) => (
                  <div
                    key={item.product.id}
                    className="flex gap-3 pb-4 border-b border-slate-100 items-center"
                  >
                    <div className="w-16 h-16 rounded-lg overflow-hidden bg-zinc-900 shrink-0">
                      <ResilientImage
                        src={item.product.imageUrl}
                        alt={item.product.title}
                        className="w-full h-full object-cover"
                      />
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-xs font-bold text-zinc-950 line-clamp-1">
                        {item.product.title}
                      </p>
                      <p className="text-xs font-semibold text-emerald-700 mt-0.5 tabular-nums">
                        {formatVND(item.product.price)}
                      </p>
                      <div className="flex items-center gap-2 mt-2">
                        <button
                          type="button"
                          onClick={() => updateCartQty(item.product.id, -1)}
                          className="w-6 h-6 border border-slate-300 rounded flex items-center justify-center"
                        >
                          <Minus className="w-3 h-3" />
                        </button>
                        <span className="text-xs font-bold tabular-nums w-5 text-center">
                          {item.quantity}
                        </span>
                        <button
                          type="button"
                          onClick={() => updateCartQty(item.product.id, 1)}
                          className="w-6 h-6 border border-slate-300 rounded flex items-center justify-center"
                        >
                          <Plus className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => updateCartQty(item.product.id, -item.quantity)}
                      className="text-slate-400 hover:text-red-600"
                      aria-label="Xóa sản phẩm"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))
              )}
            </div>

            {cart.length > 0 && (
              <form
                onSubmit={handleCheckout}
                className="p-6 border-t border-slate-200 bg-slate-50 space-y-3"
              >
                <div className="flex justify-between text-xs text-slate-600 tabular-nums">
                  <span>Số dư Ví hiện tại</span>
                  <strong
                    className={
                      walletBalance >= cartSubtotal ? 'text-emerald-700' : 'text-red-600'
                    }
                  >
                    {formatVND(walletBalance)}
                  </strong>
                </div>
                <div className="flex justify-between text-sm font-extrabold text-zinc-950 tabular-nums">
                  <span>Tổng thanh toán</span>
                  <span>{formatVND(cartSubtotal)}</span>
                </div>

                {gateway === 'wallet' && walletBalance < cartSubtotal && user && (
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setCartOpen(false);
                        onOpenTopup();
                      }}
                      className="flex-1 py-2 px-2.5 bg-amber-100 text-amber-950 text-xs font-bold rounded-lg"
                    >
                      Nạp Ví ngay
                    </button>
                    {payosConfigured && (
                      <button
                        type="button"
                        onClick={() => setGateway('payos_vietqr')}
                        className="flex-1 py-2 px-2.5 bg-emerald-100 text-emerald-950 text-xs font-bold rounded-lg"
                      >
                        Dùng PayOS QR
                      </button>
                    )}
                  </div>
                )}

                {/* Payment Method Selector */}
                <div className="space-y-1.5 pt-1">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Phương thức thanh toán
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setGateway('wallet')}
                      className={`p-2 rounded-lg border text-left text-xs transition-colors ${
                        gateway === 'wallet'
                          ? 'border-emerald-700 bg-emerald-50 font-bold text-emerald-950'
                          : 'border-slate-200 bg-white text-slate-700'
                      }`}
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <Wallet className="w-3.5 h-3.5 text-emerald-700" />
                        Ví nội bộ
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setGateway('payos_vietqr')}
                      className={`p-2 rounded-lg border text-left text-xs transition-colors ${
                        gateway === 'payos_vietqr'
                          ? 'border-emerald-700 bg-emerald-50 font-bold text-emerald-950'
                          : 'border-slate-200 bg-white text-slate-700'
                      }`}
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <QrCode className="w-3.5 h-3.5 text-emerald-700" />
                        PayOS VietQR
                      </span>
                    </button>
                    {settings.sandboxModeEnabled && (
                      <>
                        <button
                          type="button"
                          onClick={() => setGateway('vnpay_sandbox')}
                          className={`p-2 rounded-lg border text-left text-xs transition-colors ${
                            gateway === 'vnpay_sandbox'
                              ? 'border-emerald-700 bg-emerald-50 font-bold text-emerald-950'
                              : 'border-slate-200 bg-white text-slate-700'
                          }`}
                        >
                          <span className="inline-flex items-center gap-1.5">
                            <CreditCard className="w-3.5 h-3.5 text-emerald-700" />
                            VNPay Sandbox
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setGateway('momo_sandbox')}
                          className={`p-2 rounded-lg border text-left text-xs transition-colors ${
                            gateway === 'momo_sandbox'
                              ? 'border-emerald-700 bg-emerald-50 font-bold text-emerald-950'
                              : 'border-slate-200 bg-white text-slate-700'
                          }`}
                        >
                          <span className="inline-flex items-center gap-1.5">
                            <CreditCard className="w-3.5 h-3.5 text-emerald-700" />
                            MoMo Sandbox
                          </span>
                        </button>
                      </>
                    )}
                  </div>
                </div>

                <input
                  type="tel"
                  required
                  value={buyerPhone}
                  onChange={(e) => setBuyerPhone(e.target.value)}
                  placeholder="Số điện thoại nhận hàng"
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                />
                <input
                  type="text"
                  required
                  value={shippingAddress}
                  onChange={(e) => setShippingAddress(e.target.value)}
                  placeholder="Địa chỉ giao hàng hoặc tên sân bóng nhận đồ..."
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                />
                <button
                  type="submit"
                  disabled={checkingOut || (gateway === 'wallet' && walletBalance < cartSubtotal)}
                  className="w-full py-3 bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-400 text-white text-xs font-bold rounded-lg"
                >
                  {checkingOut
                    ? 'Đang xử lý thanh toán...'
                    : gateway === 'wallet'
                    ? 'Thanh toán bằng Ví nội bộ'
                    : gateway === 'payos_vietqr'
                    ? 'Tạo mã QR PayOS VietQR'
                    : 'Thanh toán qua Sandbox'}
                </button>
              </form>
            )}
          </div>
        </div>
      )}

      {/* PayOS / Sandbox Modal for Shop Checkout */}
      {(activePayosOrder || sandboxPayment) && (
        <div className="fixed inset-0 z-[60] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl max-w-md w-full overflow-hidden border border-slate-200 shadow-2xl my-6">
            <div className="bg-zinc-950 text-white px-5 py-4 flex items-center justify-between border-b border-emerald-900">
              <div>
                <p className="text-[11px] uppercase tracking-wider text-emerald-400 font-semibold">
                  Thanh toán đơn hàng Shop
                </p>
                <h3 className="text-base font-extrabold mt-0.5">
                  {activePayosOrder ? 'Quét mã PayOS VietQR' : 'Xác nhận cổng Sandbox'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => {
                  setActivePayosOrder(null);
                  setSandboxPayment(null);
                }}
                className="text-slate-300 hover:text-white p-1"
                aria-label="Đóng"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              {activePayosOrder && (
                <>
                  <div className="flex items-center justify-between text-xs bg-slate-50 border border-slate-200 px-3 py-2 rounded-lg">
                    <span className="inline-flex items-center gap-1.5 text-slate-600">
                      <Clock className="w-4 h-4 text-emerald-700" />
                      Còn lại:{' '}
                      <strong className="tabular-nums text-zinc-950">
                        {String(Math.floor(secondsLeft / 60)).padStart(2, '0')}:
                        {String(secondsLeft % 60).padStart(2, '0')}
                      </strong>
                    </span>
                    <span className="font-mono font-bold text-zinc-950">#{activePayosOrder.orderCode}</span>
                  </div>

                  {activePayosOrder.qrDataUrl && (
                    <div className="flex flex-col items-center p-3 border border-slate-200 rounded-xl bg-white">
                      <img
                        src={activePayosOrder.qrDataUrl}
                        alt="Mã QR PayOS đơn Shop"
                        className="w-52 h-52 object-contain"
                      />
                    </div>
                  )}

                  <div className="bg-slate-50 border border-slate-200 rounded-lg divide-y divide-slate-200 text-xs">
                    <div className="px-3.5 py-2 flex justify-between">
                      <span className="text-slate-600">Số tiền</span>
                      <strong className="text-zinc-950 tabular-nums">{formatVND(activePayosOrder.amount)}</strong>
                    </div>
                    {activePayosOrder.accountName && (
                      <div className="px-3.5 py-2 flex justify-between">
                        <span className="text-slate-600">Chủ tài khoản</span>
                        <span className="font-semibold text-zinc-950">{activePayosOrder.accountName}</span>
                      </div>
                    )}
                    {activePayosOrder.accountNumber && (
                      <div className="px-3.5 py-2 flex justify-between">
                        <span className="text-slate-600">Số tài khoản</span>
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard.writeText(activePayosOrder.accountNumber || '');
                            setCopiedText('stk');
                            setTimeout(() => setCopiedText(null), 1500);
                          }}
                          className="font-mono font-bold text-zinc-950 inline-flex items-center gap-1"
                        >
                          {activePayosOrder.accountNumber}
                          <Copy className="w-3 h-3" />
                        </button>
                      </div>
                    )}
                    <div className="px-3.5 py-2 flex justify-between">
                      <span className="text-slate-600">Nội dung CK</span>
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard.writeText(activePayosOrder.description);
                          setCopiedText('desc');
                          setTimeout(() => setCopiedText(null), 1500);
                        }}
                        className="font-mono font-bold text-emerald-800 inline-flex items-center gap-1"
                      >
                        {activePayosOrder.description}
                        <Copy className="w-3 h-3" />
                      </button>
                    </div>
                  </div>

                  {copiedText && (
                    <p className="text-xs text-center text-emerald-700 font-semibold">Đã sao chép!</p>
                  )}

                  <button
                    type="button"
                    disabled={checkingStatus}
                    onClick={() => void handleCheckPayOSStatus()}
                    className="w-full py-2.5 bg-zinc-950 hover:bg-zinc-800 text-white text-xs font-bold rounded-lg inline-flex items-center justify-center gap-2"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${checkingStatus ? 'animate-spin' : ''}`} />
                    {checkingStatus ? 'Đang kiểm tra...' : 'Tôi đã chuyển khoản · Kiểm tra ngay'}
                  </button>

                  <div className="flex gap-2">
                    {activePayosOrder.checkoutUrl && (
                      <a
                        href={activePayosOrder.checkoutUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="flex-1 text-center py-2.5 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold rounded-lg"
                      >
                        Mở trang PayOS
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleCancelPayOS()}
                      className="px-4 py-2.5 border border-slate-300 text-slate-700 text-xs font-bold rounded-lg"
                    >
                      Hủy đơn
                    </button>
                  </div>
                </>
              )}

              {!activePayosOrder && sandboxPayment && (
                <>
                  <div className="p-3.5 bg-amber-50 border border-amber-300 rounded-lg text-xs text-amber-900 space-y-1">
                    <p className="font-bold">
                      [SANDBOX TEST MODE] ·{' '}
                      {sandboxPayment.gateway === 'vnpay_sandbox' ? 'VNPay Sandbox' : 'MoMo Sandbox'}
                    </p>
                    <p>
                      Mã đơn: <span className="font-mono font-bold">{sandboxPayment.externalOrderCode}</span> ·{' '}
                      <strong className="tabular-nums">{formatVND(sandboxPayment.grossAmount)}</strong>
                    </p>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <button
                      type="button"
                      disabled={checkingOut}
                      onClick={() => void handleSandboxConfirm('failed')}
                      className="py-2.5 border border-red-300 text-red-700 text-xs font-bold rounded-lg"
                    >
                      Giả lập Thất bại
                    </button>
                    <button
                      type="button"
                      disabled={checkingOut}
                      onClick={() => void handleSandboxConfirm('success')}
                      className="py-2.5 bg-emerald-700 text-white text-xs font-bold rounded-lg"
                    >
                      Xác nhận (Sandbox)
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Sell Product Modal */}
      {sellModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
          <form
            onSubmit={handleCreateProduct}
            className="bg-white rounded-2xl max-w-lg w-full p-6 space-y-4 border border-slate-200 shadow-2xl my-6"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h2 className="text-lg font-extrabold text-zinc-950">Đăng bán sản phẩm / Dịch vụ</h2>
              <button
                type="button"
                onClick={() => setSellModalOpen(false)}
                className="text-slate-500 hover:text-zinc-950"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Tên sản phẩm / Dịch vụ *
              </label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="VD: Giày Nike Mercurial TF size 41 mới 98%"
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Danh mục</label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value as ShopCategory)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  {SHOP_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Tình trạng</label>
                <select
                  value={condition}
                  onChange={(e) => setCondition(e.target.value as ShopCondition)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="Mới 100%">Mới 100%</option>
                  <option value="Đã qua sử dụng">Đã qua sử dụng</option>
                  <option value="Dịch vụ">Dịch vụ</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Giá bán (đ)</label>
                <input
                  type="number"
                  min={0}
                  step={10000}
                  required
                  value={price}
                  onChange={(e) => setPrice(Number(e.target.value))}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Số lượng</label>
                <input
                  type="number"
                  min={1}
                  max={10000}
                  required
                  value={stock}
                  onChange={(e) => setStock(Number(e.target.value))}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Khu vực</label>
                <select
                  value={area}
                  onChange={(e) => setArea(e.target.value)}
                  className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  {AREAS_LIST.map((a) => (
                    <option key={a} value={a}>
                      {a}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold text-slate-700">Hình ảnh sản phẩm</label>
                <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 cursor-pointer">
                  <Upload className="w-3.5 h-3.5" />
                  {uploadingImage ? 'Đang tải...' : 'Tải ảnh từ máy'}
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void handleUploadProductImage(f);
                    }}
                  />
                </label>
              </div>
              <div className="grid grid-cols-3 gap-2">
                {SHOP_IMAGE_PRESETS.slice(0, 3).map((p) => (
                  <button
                    key={p.url}
                    type="button"
                    onClick={() => setImageUrl(p.url)}
                    className={`p-1.5 rounded-lg border text-[11px] font-medium truncate ${
                      imageUrl === p.url
                        ? 'border-emerald-700 bg-emerald-50 text-emerald-950'
                        : 'border-slate-200 text-slate-600'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Mô tả chi tiết</label>
              <textarea
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Size, độ mới, chính sách giao tại sân hoặc bảo hành..."
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>

            <button
              type="submit"
              disabled={savingProduct || uploadingImage}
              className="w-full py-3 bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-bold rounded-lg"
            >
              {savingProduct ? 'Đang đăng bán...' : 'Đăng lên Chợ Bóng Đá'}
            </button>
          </form>
        </div>
      )}
    </div>
  );
};
