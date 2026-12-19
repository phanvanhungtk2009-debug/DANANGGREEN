
import React, { useState, useCallback, useEffect, useRef } from 'react';
import * as L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { askAIAboutEnvironment } from './services/geminiService';
import { saveOfflineReport, getOfflineReports, deleteOfflineReport, compressImage } from './services/offlineService';
import type { EnvironmentalReport, AIAnalysis, ReportStatus, ChatMessage, ToastMessage, EducationalTopic, EnvironmentalPOI, EnvironmentalNotification } from './types';
import MapView from './components/MapView';
import ReportForm from './components/ReportForm';
import {
  BottomNav, DashboardView, EducationDetailModal, FloatingAIAssistant, HomeView,
  LoginView, NotificationCenter, OfflineReportsModal, OrderForm, ReportDetailModal,
  SOSView, ThankYouView, ToastContainer, type SessionUser,
} from './components/CommunityViews';

// Dữ liệu các điểm môi trường quan trọng (POIs)
const environmentalPOIs: EnvironmentalPOI[] = [
  {
    id: 'poi-1',
    type: 'NatureReserve',
    name: 'Khu bảo tồn thiên nhiên Sơn Trà',
    description: 'Một công viên quốc gia đa dạng sinh học, là nơi sinh sống của loài Voọc chà vá chân nâu quý hiếm. Nơi tuyệt vời để đi bộ đường dài và tìm hiểu về thiên nhiên.',
    latitude: 16.1333,
    longitude: 108.2833,
  },
  {
    id: 'poi-2',
    type: 'RecyclingCenter',
    name: 'Trung tâm Tái chế Đà Nẵng Xanh',
    description: 'Tiếp nhận các vật liệu có thể tái chế như nhựa, giấy, kim loại và thủy tinh. Giúp giảm thiểu rác thải và bảo vệ tài nguyên.',
    latitude: 16.031,
    longitude: 108.182,
  },
  {
    id: 'poi-3',
    type: 'CommunityCleanup',
    name: 'Điểm tập kết dọn dẹp Bãi biển Mỹ Khê',
    description: 'Điểm hẹn hàng tuần cho các tình nguyện viên tham gia các hoạt động làm sạch bãi biển, giữ gìn vẻ đẹp cho một trong những bãi biển đẹp nhất hành tinh.',
    latitude: 16.0585,
    longitude: 108.248,
  },
  {
    id: 'poi-4',
    type: 'WaterStation',
    name: 'Trạm nước uống công cộng Cầu Rồng',
    description: 'Trạm nạp nước miễn phí giúp giảm thiểu việc sử dụng chai nhựa dùng một lần. Hãy mang theo chai cá nhân của bạn!',
    latitude: 16.0615,
    longitude: 108.2275,
  },
  {
    id: 'poi-5',
    type: 'RiskPoint',
    name: 'Điểm nguy cơ ngập lụt - Hòa Vang',
    description: 'Khu vực thấp trũng, thường xuyên xảy ra ngập lụt khi có mưa lớn kéo dài. Cần theo dõi sát sao mực nước.',
    latitude: 15.985,
    longitude: 108.152,
  },
  {
    id: 'poi-6',
    type: 'RiskPoint',
    name: 'Điểm nguy cơ sạt lở - Bán đảo Sơn Trà',
    description: 'Đoạn đường có độ dốc lớn, kết cấu địa chất yếu, dễ xảy ra sạt lở đất đá trong mùa mưa bão.',
    latitude: 16.125,
    longitude: 108.275,
  },
  {
    id: 'poi-7',
    type: 'RiskPoint',
    name: 'Khu vực ô nhiễm không khí cao - KCN Hòa Khánh',
    description: 'Nơi tập trung nhiều nhà máy sản xuất, chỉ số AQI thường xuyên ở mức cảnh báo. Khuyến nghị đeo khẩu trang khi di chuyển qua đây.',
    latitude: 16.068,
    longitude: 108.145,
  },
];

const App: React.FC = () => {
  const [reports, setReports] = useState<EnvironmentalReport[]>([]);
  const [view, setView] = useState<'home' | 'map' | 'form' | 'thankYou' | 'environmentalMap' | 'sos' | 'login' | 'dashboard'>('home');
  const [previousView, setPreviousView] = useState<'home' | 'map' | 'environmentalMap'>('home');
  const [selectedReport, setSelectedReport] = useState<EnvironmentalReport | null>(null);
  const [loadingReportDetails, setLoadingReportDetails] = useState(false);
  const [mapFocus, setMapFocus] = useState<[number, number] | null>(null);
  const [focusedReport, setFocusedReport] = useState<EnvironmentalReport | null>(null);
  const detailRequest = useRef<AbortController | null>(null);
  const pendingCount = useRef(0);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [userPoints, setUserPoints] = useState<number>(0);
  const [lastAwardedPoints, setLastAwardedPoints] = useState<number>(0);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [selectedEducationTopic, setSelectedEducationTopic] = useState<EducationalTopic | null>(null);
  const [mapViewState, setMapViewState] = useState({
    center: [15.85, 108.3] as [number, number],
    zoom: 10,
  });
  
  // Auth State
  const [user, setUser] = useState<SessionUser | null>(null);

  // Notifications State
  const [notifications, setNotifications] = useState<EnvironmentalNotification[]>([]);

  // State cho Trợ lý AI nổi
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([
    { 
      role: 'model', 
      content: 'Xin chào! Tôi là Trợ lý AI của DA NANG GREEN. Tôi có thể giúp gì cho bạn hôm nay?',
      suggestions: [
        "Cách phân loại rác đúng cách?",
        "Báo cáo một điểm xả rác trái phép.",
        "Một số mẹo tiết kiệm nước là gì?",
      ]
    }
  ]);
  const [isChatLoading, setIsChatLoading] = useState<boolean>(false);
  const [isChatOpen, setIsChatOpen] = useState(false);
  const [dataState, setDataState] = useState<'loading' | 'ready' | 'error'>('loading');
  
  // Offline Mode State
  const [isOnline, setIsOnline] = useState<boolean>(navigator.onLine);
  const [pendingReportsCount, setPendingReportsCount] = useState<number>(0);
  useEffect(() => { pendingCount.current = pendingReportsCount; }, [pendingReportsCount]);
  const [isOfflineModalOpen, setIsOfflineModalOpen] = useState(false);

  const [isOrderFormOpen, setIsOrderFormOpen] = useState(false);

  // Load user from local storage on mount
  useEffect(() => {
    const storedUser = localStorage.getItem('user');
    if (storedUser) {
      try {
        setUser(JSON.parse(storedUser));
      } catch (e) {
        localStorage.removeItem('user');
      }
    }
  }, []);

  useEffect(() => {
    if (!user || user.role === 'citizen') return;
    const token = localStorage.getItem('token');
    if (!token) return;

    const controller = new AbortController();
    let fetching = false;
    const refresh = async () => {
      if (fetching || !navigator.onLine || document.visibilityState !== 'visible') return;
      fetching = true;
      try {
        const response = await fetch('/api/notifications', {
          headers: { Authorization: `Bearer ${token}` },
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)]),
        });
        if (!response.ok) return;
        const incoming: EnvironmentalNotification[] = await response.json();
        if (!controller.signal.aborted) {
          setNotifications(current => {
            const readIds = new Set(current.filter(item => item.isRead).map(item => item.id));
            return incoming.map(item => readIds.has(item.id) ? { ...item, isRead: true } : item);
          });
        }
      } catch {
        // The next refresh retries a temporarily unavailable connection.
      } finally {
        fetching = false;
      }
    };

    void refresh();
    const interval = window.setInterval(refresh, 30_000);
    window.addEventListener('online', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      controller.abort();
      window.clearInterval(interval);
      window.removeEventListener('online', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [user]);

  // Fetch reports from API
  const fetchReports = async (retries = 3) => {
    if (!navigator.onLine) { setDataState('error'); return; }
    try {
      console.log("Fetching reports from /api/reports...");
      const response = await fetch('/api/reports?summary=1', { signal: AbortSignal.timeout(12_000) });
      console.log(`Fetch reports status: ${response.status} ${response.statusText}`);
      
      const contentType = response.headers.get("content-type");
      console.log(`Fetch reports content-type: ${contentType}`);

      if (response.ok) {
        const text = await response.text();
        try {
          const data = JSON.parse(text);
          const parsedData = data.map((report: any) => ({
            ...report,
            timestamp: new Date(report.timestamp)
          }));
          setReports(parsedData);
          setDataState('ready');
        } catch (parseError) {
          console.error("Failed to parse reports JSON. Response text starts with:", text.substring(0, 100));
          throw parseError;
        }
      } else {
        setDataState('error');
        if (!retries || response.status === 503) return;
        setTimeout(() => fetchReports(retries - 1), 2000);
      }
    } catch (error) {
      setDataState('error');
      console.error("Failed to fetch reports:", error);
      if (retries > 0) {
        console.warn(`Fetch reports threw error. Retrying in 2s... (${retries} left)`);
        setTimeout(() => fetchReports(retries - 1), 2000);
      }
    }
  };

  useEffect(() => {
    fetchReports();
    
    if (isOnline) {
      const interval = window.setInterval(() => {
        if (document.visibilityState !== 'visible') return;
        void fetchReports(0);
        if (pendingCount.current) void syncOfflineReports(false);
      }, 30_000);
      return () => window.clearInterval(interval);
    }
  }, [isOnline]);

  // Effect to handle online/offline status and sync
  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      addToast('Đã kết nối lại Internet. Đang đồng bộ dữ liệu...', 'success');
      syncOfflineReports();
      fetchReports(); // Refresh data
    };

    const handleOffline = () => {
      setIsOnline(false);
      addToast('Mất kết nối. Bạn có thể lưu bản nháp trong trang đang mở.', 'warning');
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    // Initial check for pending reports
    updatePendingReportsCount();

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const updatePendingReportsCount = () => {
    getOfflineReports().then(reports => {
      setPendingReportsCount(reports.length);
      if (navigator.onLine && reports.length > 0) {
        syncOfflineReports();
      }
    }).catch(() => setPendingReportsCount(0));
  };

  const isSyncingOfflineReports = useRef(false);
  const syncOfflineReports = async (manual = true) => {
    if (isSyncingOfflineReports.current) return;
    isSyncingOfflineReports.current = true;
    try {
      const offlineReports = await getOfflineReports();
      if (offlineReports.length === 0) return;

      let sentCount = 0;
      for (const report of offlineReports) {
        try {
          const response = await fetch('/api/reports', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(report),
            signal: AbortSignal.timeout(12_000),
          });
          
          if (response.ok) {
            await deleteOfflineReport(report.id);
            sentCount += 1;
          } else if (response.status === 429 || response.status >= 500) {
            break;
          } else {
            console.error(`Failed to sync report ${report.id}: ${response.statusText}`);
          }
        } catch (err) {
          console.error(`Error syncing report ${report.id}:`, err);
          break;
        }
      }

      const remaining = (await getOfflineReports()).length;
      setPendingReportsCount(remaining);
      if (sentCount) {
        addToast(`Đã gửi ${sentCount} báo cáo ngoại tuyến.`, 'success');
        fetchReports();
      }
      if (remaining && manual) addToast(`Còn ${remaining} báo cáo đang chờ gửi.`, 'warning');

    } catch (error) {
      console.error("Sync failed:", error);
      if (manual) addToast('Đồng bộ thất bại. Vui lòng thử lại sau.', 'error');
    } finally {
      isSyncingOfflineReports.current = false;
    }
  };

  // Effect để tải điểm từ localStorage khi render lần đầu
  useEffect(() => {
    try {
      const savedPoints = localStorage.getItem('daNangGreenUserPoints');
      if (savedPoints) {
        setUserPoints(parseInt(savedPoints, 10) || 0);
      }
    } catch (error) {
      console.error("Lỗi khi tải điểm từ localStorage:", error);
    }
  }, []);

  // Effect để lưu điểm vào localStorage mỗi khi chúng thay đổi
  useEffect(() => {
    try {
      localStorage.setItem('daNangGreenUserPoints', userPoints.toString());
    } catch (error) {
      console.error("Lỗi khi lưu điểm vào localStorage:", error);
    }
  }, [userPoints]);

  const addToast = useCallback((message: string, type: 'success' | 'error' | 'warning' = 'success') => {
    const id = Date.now() + Math.random();
    setToasts(prevToasts => [...prevToasts, { id, message, type }]);
  }, []);

  const removeToast = useCallback((id: number) => {
    setToasts(prevToasts => prevToasts.filter(toast => toast.id !== id));
  }, []);

  const handleStartNewReport = (currentView: 'home' | 'map' | 'environmentalMap') => {
    setPreviousView(currentView);
    setView('form');
  };

  const handleAddNewReport = async (
    mediaFile: File | null,
    userDescription: string,
    coords: { latitude: number; longitude: number },
    aiAnalysis: AIAnalysis
  ) => {
    setIsLoading(true);
    setError(null);
    
    try {
      const mediaUrl = mediaFile ? await compressImage(mediaFile) : '';
      const newReport: EnvironmentalReport = {
        id: crypto.randomUUID(),
        mediaUrl,
        mediaType: mediaFile?.type.startsWith('video/') ? 'video' : 'image',
        latitude: coords.latitude,
        longitude: coords.longitude,
        userDescription,
        description: aiAnalysis.description,
        aiAnalysis,
        status: 'Báo cáo mới',
        timestamp: new Date(),
      };

      let sent = false;
      if (navigator.onLine) {
        const response = await fetch('/api/reports', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(newReport),
          signal: AbortSignal.timeout(12000),
        }).catch(() => null);
        sent = response?.ok ?? false;
        if (response && response.status < 500 && response.status !== 429 && !sent) {
          const detail = await response.json().catch(() => null);
          throw new Error(detail?.message || 'Máy chủ không chấp nhận báo cáo.');
        }
      }

      if (sent) {
        setUserPoints(points => points + 10);
        setLastAwardedPoints(10);
        addToast('Đã gửi báo cáo.');
        void fetchReports(0);
      } else {
        await saveOfflineReport(newReport);
        setPendingReportsCount(count => count + 1);
        setLastAwardedPoints(0);
        addToast('Đã lưu bản nháp trên thiết bị.', 'warning');
      }

      setView('thankYou');
      setIsLoading(false);

    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : 'Đã xảy ra lỗi không xác định.';
      setError(`Lỗi khi tạo báo cáo: ${errorMessage}`);
      setIsLoading(false);
      console.error(err);
    }
  };
  
  const handleUpdateReportStatus = async (reportId: string) => {
     const statusCycle: Record<ReportStatus, ReportStatus> = {
      'Báo cáo mới': 'Đang xử lý',
      'Đang xử lý': 'Đã xử lý',
      'Đã xử lý': 'Báo cáo mới',
    };
    
    const currentReport = selectedReport?.id === reportId ? selectedReport : reports.find(r => r.id === reportId);
    if (!currentReport) return;

    const newStatus = statusCycle[currentReport.status];

    try {
        const response = await fetch(`/api/reports/${encodeURIComponent(reportId)}/status`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token') || ''}` },
            body: JSON.stringify({ status: newStatus }),
        });

        if (response.ok) {
            setReports(prevReports =>
                prevReports.map(report =>
                  report.id === reportId
                    ? { ...report, status: newStatus }
                    : report
                )
              );
              setSelectedReport(prev => prev?.id === reportId ? { ...prev, status: newStatus } : prev);
              setFocusedReport(prev => prev?.id === reportId ? { ...prev, status: newStatus } : prev);
              addToast('Cập nhật trạng thái báo cáo thành công!');
        } else {
            addToast('Không thể cập nhật trạng thái. Kiểm tra quyền và thử lại.', 'error');
        }
    } catch (error) {
        addToast('Lỗi cập nhật trạng thái', 'error');
    }
  };

  const handleExternalAnalysis = async (reportId: string, mediaUrl: string) => {
    try {
      const response = await fetch('/api/external-analysis', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token') || ''}` },
        body: JSON.stringify({ reportId, data: mediaUrl }),
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(errorData.message || 'Lỗi khi gọi mô hình ngoài');
      }

      return await response.json();
    } catch (error: any) {
      addToast(error.message || 'Lỗi kết nối mô hình ngoài', 'error');
      throw error;
    }
  };

  const openReport = async (id: string, summary?: EnvironmentalReport, focus = false) => {
    detailRequest.current?.abort();
    const controller = new AbortController();
    detailRequest.current = controller;
    setSelectedReport(summary ?? null);
    setLoadingReportDetails(true);
    try {
      const response = await fetch(`/api/reports/${encodeURIComponent(id)}`, {
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)]),
      });
      if (!response.ok) {
        throw new Error(response.status === 404 ? 'Không còn tìm thấy báo cáo.' : 'Chưa tải được chi tiết báo cáo.');
      }
      const report: EnvironmentalReport = await response.json();
      if (controller.signal.aborted) return;
      report.timestamp = new Date(report.timestamp);
      setSelectedReport(report);
      if (focus && Number.isFinite(report.latitude) && Number.isFinite(report.longitude)) {
        setFocusedReport(report);
        setMapFocus([report.latitude, report.longitude]);
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        addToast(error instanceof Error && error.name === 'Error' ? error.message : 'Chưa tải được chi tiết báo cáo.', 'warning');
      }
    } finally {
      if (!controller.signal.aborted) setLoadingReportDetails(false);
    }
  };

  const closeReport = () => {
    detailRequest.current?.abort();
    setSelectedReport(null);
    setLoadingReportDetails(false);
  };

  const handleSelectReport = (report: EnvironmentalReport) => void openReport(report.id, report);

  const handleChatSubmit = async (userMessage: string) => {
    if (!userMessage.trim() || isChatLoading) return;

    const newUserMessage: ChatMessage = { role: 'user', content: userMessage };
    setChatMessages(prev => [...prev, newUserMessage]);
    setIsChatLoading(true);

    try {
      const aiResponse = await askAIAboutEnvironment(userMessage);
      const newAiMessage: ChatMessage = {
        role: 'model',
        content: aiResponse.text,

      };
      setChatMessages(prev => [...prev, newAiMessage]);
    } catch (error) {
      const errorMessage: ChatMessage = { role: 'model', content: error instanceof Error ? error.message : "Trợ lý tạm thời không khả dụng." };
      setChatMessages(prev => [...prev, errorMessage]);
    } finally {
      setIsChatLoading(false);
    }
  };

  const handleClearChat = () => {
    setChatMessages([
      { 
        role: 'model', 
        content: 'Xin chào! Tôi là Trợ lý AI của DA NANG GREEN. Tôi có thể giúp gì cho bạn hôm nay?',
        suggestions: [
          "Cách phân loại rác đúng cách?",
          "Báo cáo một điểm xả rác trái phép.",
          "Một số mẹo tiết kiệm nước là gì?",
        ]
      }
    ]);
  };

  const handleNavigateFromThankYou = (destination: 'home' | 'map') => {
    setView(destination);
    setLastAwardedPoints(0); // Đặt lại điểm để thông báo không hiển thị lại
  };

  const handleSelectReportAndNavigateToMap = (report: EnvironmentalReport) => {
    setView('map');
    setFocusedReport(null);
    if (Number.isFinite(report.latitude) && Number.isFinite(report.longitude)) {
      setMapFocus([report.latitude, report.longitude]);
    }
    void openReport(report.id, report);
  };

  const handleSelectEducationTopic = (topic: EducationalTopic) => {
    setSelectedEducationTopic(topic);
  };

  const handleCloseEducationModal = () => {
    setSelectedEducationTopic(null);
  };

  const handleMapViewChange = useCallback((center: L.LatLng, zoom: number) => {
    setMapViewState({ center: [center.lat, center.lng], zoom });
  }, []);

  const handleLogin = (userData: SessionUser) => {
    setUser(userData);
    setView('dashboard');
  };

  const handleLogout = async () => {
    localStorage.removeItem('token');
    localStorage.removeItem('user');
    setUser(null);
    setNotifications([]);
    setView('home');
    addToast('Đã đăng xuất thành công', 'success');
  };

  const handleMarkNotificationAsRead = async (id: number) => {
    try {
      const token = localStorage.getItem('token');
      const response = await fetch(`/api/notifications/${id}/read`, {
        method: 'PATCH',
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (!response.ok) throw new Error('Không thể cập nhật thông báo.');
      setNotifications(prev => prev.map(n => n.id === id ? { ...n, isRead: true } : n));
    } catch (error) {
      console.error("Failed to mark notification as read:", error);
    }
  };

  const handleMarkAllNotificationsAsRead = async () => {
    try {
      const token = localStorage.getItem('token');
      const response = await fetch('/api/notifications/read-all', {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (!response.ok) throw new Error('Không thể cập nhật thông báo.');
      setNotifications(prev => prev.map(n => ({ ...n, isRead: true })));
    } catch (error) {
      console.error("Failed to mark all notifications as read:", error);
    }
  };

  const handleSelectReportFromNotification = (reportId: string) => {
    setView('map');
    void openReport(reportId, reports.find(report => report.id === reportId), true);
  };

  const mapReports = focusedReport && !reports.some(report => report.id === focusedReport.id)
    ? [...reports, focusedReport]
    : reports;

  const renderContent = () => {
    switch(view) {
      case 'home':
        return <HomeView
                  dataState={dataState}
                  reports={reports} 
                  onNavigateToMap={() => setView('map')} 
                  onStartNewReport={() => handleStartNewReport('home')}
                  onSelectReportAndNavigateToMap={handleSelectReportAndNavigateToMap}
                  onSelectEducationTopic={handleSelectEducationTopic}
                  onNavigateToEnvironmentalMap={() => setView('environmentalMap')}
                  onNavigateToSOS={() => setView('sos')}
                  onOpenOrderForm={() => {
                    if (!user) {
                      addToast('Vui lòng đăng nhập để đổi quà!', 'warning');
                      setView('login');
                    } else {
                      setIsOrderFormOpen(true);
                    }
                  }}
                />;
      case 'map':
        return <MapView
                  reports={mapReports}
                  onSelectReport={handleSelectReport} 
                  onNavigateHome={() => setView('home')}
                  onStartNewReport={() => handleStartNewReport('map')}
                  initialViewState={mapViewState}
                  onViewChange={handleMapViewChange}
                  focus={mapFocus}
                  onFocusHandled={() => setMapFocus(null)}
                />;
      case 'form':
        return <ReportForm
                  onSubmit={handleAddNewReport}
                  onCancel={() => { setView(previousView); setError(null); }}
                  isLoading={isLoading}
                  error={error}
                  isOnline={isOnline}
                />;
      case 'thankYou':
        return <ThankYouView
                  awardedPoints={lastAwardedPoints}
                  onNavigateHome={() => handleNavigateFromThankYou('home')}
                  onNavigateToMap={() => handleNavigateFromThankYou('map')}
                />;
      case 'environmentalMap':
        return <MapView
                  reports={reports}
                  pois={environmentalPOIs}
                  onNavigateHome={() => setView('home')}
                  onSelectReport={handleSelectReport}
                  onStartNewReport={() => handleStartNewReport('environmentalMap')}
                  initialViewState={mapViewState}
                />;
      case 'sos':
        return <SOSView onClose={() => setView('home')} />;
      case 'login':
        return <LoginView onLogin={handleLogin} />;
      case 'dashboard':
        return <DashboardView 
                  user={user} 
                  reports={reports} 
                  onSelectReport={handleSelectReportFromNotification}
                />;
      default:
        return <HomeView
                  dataState={dataState}
                  reports={reports} 
                  onNavigateToMap={() => setView('map')} 
                  onStartNewReport={() => handleStartNewReport('home')}
                  onSelectReportAndNavigateToMap={handleSelectReportAndNavigateToMap}
                  onSelectEducationTopic={handleSelectEducationTopic}
                   onNavigateToEnvironmentalMap={() => setView('environmentalMap')}
                   onNavigateToSOS={() => setView('sos')}
                   onOpenOrderForm={() => {
                     if (!user) {
                       addToast('Vui lòng đăng nhập để đổi quà!', 'warning');
                       setView('login');
                     } else {
                       setIsOrderFormOpen(true);
                     }
                   }}
                />;
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 font-sans text-slate-800 flex flex-col selection:bg-brand-100 selection:text-brand-900 relative">
      {/* Background Decorative Elements */}
      <div className="fixed inset-0 pointer-events-none overflow-hidden z-0">
        <div className="absolute top-[-10%] right-[-10%] w-[50%] h-[50%] bg-brand-100/40 rounded-full blur-[120px] animate-pulse"></div>
        <div className="absolute bottom-[-10%] left-[-10%] w-[50%] h-[50%] bg-blue-100/40 rounded-full blur-[120px] animate-pulse" style={{ animationDelay: '2s' }}></div>
      </div>

      <ToastContainer toasts={toasts} onDismiss={removeToast} />
      
      {/* Header - Glassmorphism style */}
      {!(view === 'map' || view === 'environmentalMap') && (
        <header className="glass-header sticky top-0 z-50 transition-all duration-300">
          <div className="container mx-auto px-3 sm:px-6 lg:px-8 py-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center space-x-3 cursor-pointer group" onClick={() => setView('home')}>
               <div className="p-2 bg-brand-600 rounded-xl shadow-lg shadow-brand-200 group-hover:scale-110 transition-transform duration-300">
                  <span aria-hidden="true">🌿</span>
               </div>
              <div className="flex flex-col">
                <h1 className="text-lg sm:text-xl font-extrabold tracking-tight text-slate-900 leading-none">
                  DA NANG <span className="text-brand-600">GREEN</span>
                </h1>
                <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mt-1 hidden xs:block">Giám sát môi trường bằng AI</span>
              </div>
            </div>
            
             <div className="flex flex-wrap items-center gap-2 sm:gap-4">
                {/* Offline Indicator */}
                {(!isOnline || pendingReportsCount > 0) && (
                  <button 
                    onClick={() => setIsOfflineModalOpen(true)}
                    className="flex items-center space-x-1 bg-amber-100 text-amber-800 px-3 py-1.5 rounded-full text-[10px] sm:text-xs font-bold animate-pulse hover:bg-amber-200 transition-colors"
                  >
                    <span aria-hidden="true">☁</span>
                    <span>Bản nháp ({pendingReportsCount})</span>
                  </button>
                )}

                {/* Points Display */}
                <div className="flex items-center space-x-2 bg-white border border-slate-100 text-slate-700 font-bold px-3 sm:px-4 py-1.5 rounded-full text-xs sm:text-sm shadow-sm hover:shadow-md transition-shadow">
                    <span aria-hidden="true">★</span>
                    <span className="hidden xs:inline">Điểm:</span>
                    <span className="text-brand-600">{userPoints}</span>
                </div>

                {/* Notifications - Mobile & Desktop */}
                {user && user.role !== 'citizen' && (
                  <div className="flex items-center">
                    <NotificationCenter 
                      notifications={notifications}
                      onMarkAsRead={handleMarkNotificationAsRead}
                      onMarkAllAsRead={handleMarkAllNotificationsAsRead}
                      onSelectReport={handleSelectReportFromNotification}
                    />
                  </div>
                )}

                {/* Auth - Desktop Only */}
                <div className="hidden md:flex items-center space-x-3 border-l border-slate-200 pl-4 ml-2">
                  {user ? (
                    <div className="flex items-center space-x-3">
                      <button 
                        onClick={() => setView('dashboard')}
                        className="flex items-center gap-2 px-3 py-1.5 bg-slate-100 hover:bg-slate-200 rounded-xl transition-colors"
                      >
                        <div className="w-6 h-6 rounded-full bg-brand-100 flex items-center justify-center text-brand-700 text-[10px] font-bold">
                          {(user.fullName || user.username || 'U').charAt(0)}
                        </div>
                        <span className="text-xs font-bold text-slate-700">Bảng điều khiển</span>
                      </button>
                      <button 
                        onClick={handleLogout}
                        className="p-2 text-slate-400 hover:text-red-500 hover:bg-red-50 rounded-xl transition-all"
                        title="Đăng xuất"
                      >
                        <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"></path><polyline points="16 17 21 12 16 7"></polyline><line x1="21" y1="12" x2="9" y2="12"></line></svg>
                      </button>
                    </div>
                  ) : (
                    <button 
                      onClick={() => setView('login')}
                      className="px-4 py-2 bg-slate-900 text-white text-xs font-bold rounded-xl hover:bg-slate-800 transition-all shadow-md shadow-slate-200 active:scale-95"
                    >
                      Đăng nhập
                    </button>
                  )}
                </div>

              </div>
          </div>
        </header>
      )}
      
      <main className="flex-grow relative flex flex-col pb-[calc(5rem+env(safe-area-inset-bottom))] md:pb-0">
         {renderContent()}
        {loadingReportDetails && !selectedReport && <p role="status" className="px-4">Đang tải báo cáo…</p>}
        
        {selectedReport && (
          <ReportDetailModal
            report={selectedReport}
            onClose={closeReport}
            loadingDetails={loadingReportDetails}
            onUpdateStatus={user && (['admin', 'environment_department'].includes(user.role) ||
              (['district_manager', 'department_manager'].includes(user.role) &&
                user.area && user.area !== 'All' && user.area === selectedReport.area))
              ? handleUpdateReportStatus : undefined}
            onExternalAnalysis={user && user.role !== 'citizen' ? handleExternalAnalysis : undefined}
          />
        )}

        {selectedEducationTopic && (
          <EducationDetailModal
            topic={selectedEducationTopic}
            onClose={handleCloseEducationModal}
          />
        )}

        <OfflineReportsModal 
          isOpen={isOfflineModalOpen}
          onClose={() => setIsOfflineModalOpen(false)}
          onReportsChanged={updatePendingReportsCount}
        />

        {isOrderFormOpen && (
          <OrderForm 
            onClose={() => setIsOrderFormOpen(false)} 
            onSuccess={() => {
              addToast('Đã nhận đơn hàng của bạn!', 'success');
            }}
          />
        )}
      </main>

      {/* Bottom Navigation for Mobile */}
      <BottomNav 
        activeView={view} 
        onNavigate={setView} 
        isLoggedIn={!!user}
        onLogout={handleLogout}
        unreadNotificationsCount={notifications.filter(n => !n.isRead).length}
      />

      {/* Trợ lý AI nổi */}
      <FloatingAIAssistant
        isOpen={isChatOpen}
        onToggle={() => setIsChatOpen(prev => !prev)}
        messages={chatMessages}
        isLoading={isChatLoading}
        onSubmit={handleChatSubmit}
        onClearChat={handleClearChat}
      />
    </div>
  );
};

export default App;
