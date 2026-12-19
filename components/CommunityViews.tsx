import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { ChatMessage, EducationalTopic, EnvironmentalNotification, EnvironmentalReport, ToastMessage } from '../types';
import { deleteOfflineReport, getOfflineReports } from '../services/offlineService';

export interface SessionUser {
  username: string;
  role: string;
  area?: string;
  fullName?: string;
  organizationName?: string;
}

const panel = 'glass-card p-5 sm:p-8 w-full max-w-3xl mx-auto my-5';
const topic: EducationalTopic = {
  id: 'sort-waste', title: 'Phân loại rác tại nhà', icon: null,
  description: 'Tách riêng vật liệu sạch có thể tái chế và rác sinh hoạt.',
  details: { importance: 'Phân loại tại nguồn giúp việc thu gom dễ hơn.', solutions: [
    { title: 'Tái chế', description: 'Giữ giấy, chai và lon sạch, khô và chuyển đến điểm thu gom phù hợp.' },
    { title: 'Rác đặc thù', description: 'Để pin và thiết bị điện tử riêng, hỏi điểm tiếp nhận tại địa phương.' },
  ], tip: 'Theo dõi hướng dẫn phân loại của nơi bạn sinh sống.' },
};

function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return createPortal(<div className="fixed inset-0 z-[70] grid place-items-center bg-slate-950/60 p-4">
    <section className="bg-white rounded-2xl p-5 w-full max-w-xl max-h-[85dvh] overflow-auto" role="dialog" aria-modal="true" aria-label={title}>
      <div className="flex justify-between gap-4 items-start mb-4">
        <h2 className="text-xl font-bold">{title}</h2>
        <button type="button" autoFocus className="btn-secondary" onClick={onClose}>Đóng</button>
      </div>
      {children}
    </section>
  </div>, document.body);
}

type ReportRowsProps = { reports: EnvironmentalReport[]; onSelect: (report: EnvironmentalReport) => void };
function ReportRows({ reports, onSelect }: ReportRowsProps) {
  return <ul className="space-y-2">
    {reports.map(report => <li key={report.id}>
      <button className="w-full p-3 bg-white text-left rounded-lg border border-slate-200" onClick={() => onSelect(report)}>
        <strong>{report.aiAnalysis?.issueType || 'Sự cố môi trường'}</strong>
        <span className="block text-sm text-slate-700">{report.area || 'Đà Nẵng'} · {report.status}</span>
        <span className="block break-words">{report.userDescription || report.description}</span>
      </button>
    </li>)}
  </ul>;
}

export function HomeView({ reports, dataState, onNavigateToMap, onStartNewReport, onSelectReportAndNavigateToMap, onSelectEducationTopic, onNavigateToEnvironmentalMap, onNavigateToSOS, onOpenOrderForm }: {
  reports: EnvironmentalReport[]; dataState: 'loading' | 'ready' | 'error';
  onNavigateToMap: () => void; onStartNewReport: () => void; onSelectReportAndNavigateToMap: ReportRowsProps['onSelect'];
  onSelectEducationTopic: (value: EducationalTopic) => void; onNavigateToEnvironmentalMap: () => void;
  onNavigateToSOS: () => void; onOpenOrderForm: () => void;
}) {
  return <div className="container mx-auto px-4 py-6 space-y-6">
    <section className="bg-brand-900 text-white rounded-3xl p-6 sm:p-12">
      <h1 className="text-3xl sm:text-5xl font-black">Cùng giữ Đà Nẵng xanh</h1>
      <p className="mt-3 max-w-xl text-brand-50">Ghi nhận rác thải, ngập lụt và các sự cố môi trường quanh bạn. Theo dõi tình trạng xử lý trên bản đồ cộng đồng.</p>
      <div className="mt-5 flex flex-wrap gap-2">
        <button className="btn-primary" onClick={onStartNewReport}>Báo cáo sự cố</button>
        <button className="btn-secondary" onClick={onNavigateToMap}>Bản đồ sự cố</button>
        <button className="btn-secondary" onClick={onNavigateToEnvironmentalMap}>Bản đồ xanh</button>
        <button className="btn-secondary" onClick={onNavigateToSOS}>SOS</button>
      </div>
    </section>
    <section>
      <h2 className="text-xl font-bold mb-3">Báo cáo gần đây</h2>
      {dataState !== 'ready' && <p role="status" className="mb-3">{dataState === 'loading' ? 'Đang tải…' : 'Chưa tải được báo cáo. Bạn vẫn có thể lưu bản nháp trên thiết bị.'}</p>}
      {reports.length > 0 && <ReportRows reports={reports.slice(0, 5)} onSelect={onSelectReportAndNavigateToMap} />}
      {dataState === 'ready' && !reports.length && <p>Chưa có báo cáo.</p>}
    </section>
    <div className="flex flex-wrap gap-2">
      <button className="btn-secondary" onClick={() => onSelectEducationTopic(topic)}>Kiến thức phân loại rác</button>
      <button className="btn-secondary" onClick={onOpenOrderForm}>Đăng ký nhận vật phẩm</button>
    </div>
  </div>;
}

export function ReportDetailModal({ report, onClose, loadingDetails, onUpdateStatus, onExternalAnalysis }: {
  report: EnvironmentalReport; onClose: () => void; loadingDetails?: boolean; onUpdateStatus?: (id: string) => Promise<void>;
  onExternalAnalysis?: (id: string, url: string) => Promise<unknown>;
}) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState('');
  const allowedMedia = /^https:\/\//i.test(report.mediaUrl) || /^data:(image\/(jpeg|png|webp)|video\/(mp4|webm));base64,/.test(report.mediaUrl);
  return <Dialog title={report.aiAnalysis?.issueType || 'Chi tiết báo cáo'} onClose={onClose}>
    <p className="mb-3">{report.status} · {report.area || 'Đà Nẵng'}</p>
    {loadingDetails && <p role="status">Đang tải tệp đính kèm…</p>}
    {report.mediaUnavailable && <p role="status">Tệp đính kèm cũ vượt giới hạn hiển thị.</p>}
    {allowedMedia && (report.mediaType === 'video'
      ? <video className="w-full max-h-80" src={report.mediaUrl} controls preload="metadata" />
      : <img className="w-full max-h-80 object-contain" src={report.mediaUrl} alt="Ảnh đính kèm báo cáo" referrerPolicy="no-referrer" />)}
    <p className="my-3 break-words">{report.userDescription || report.description}</p>
    {onUpdateStatus && <button className="btn-primary" disabled={busy || loadingDetails} onClick={async () => {
      setBusy(true);
      try { await onUpdateStatus(report.id); } finally { setBusy(false); }
    }}>Chuyển trạng thái xử lý</button>}
    {onExternalAnalysis && allowedMedia && <button className="btn-secondary" disabled={busy} onClick={async () => {
      setBusy(true);
      try {
        const data = await onExternalAnalysis(report.id, report.mediaUrl);
        setResult(JSON.stringify(data, null, 2));
      } catch { setResult('Phân tích chưa khả dụng.'); } finally { setBusy(false); }
    }}>Phân tích tệp</button>}
    {result && <pre className="whitespace-pre-wrap break-words mt-3 text-xs">{result}</pre>}
  </Dialog>;
}

export function EducationDetailModal({ topic: item, onClose }: { topic: EducationalTopic; onClose: () => void }) {
  return <Dialog title={item.title} onClose={onClose}>
    <p>{item.details.importance}</p>
    <ul className="list-disc pl-5 my-3">{item.details.solutions.map(s => <li key={s.title}><b>{s.title}</b> {s.description}</li>)}</ul>
    <p>{item.details.tip}</p>
  </Dialog>;
}

export function ThankYouView({ awardedPoints, onNavigateHome, onNavigateToMap }: {
  awardedPoints: number; onNavigateHome: () => void; onNavigateToMap: () => void;
}) {
  return <section className={panel}>
    <h1 className="text-2xl font-bold mb-2">{awardedPoints ? 'Đã gửi báo cáo' : 'Đã lưu bản nháp'}</h1>
    <p className="mb-4">{awardedPoints ? 'Báo cáo đã được ghi nhận.' : 'Báo cáo sẽ được gửi lại khi kết nối máy chủ khả dụng.'}</p>
    <button className="btn-primary mr-2" onClick={onNavigateToMap}>Xem bản đồ</button>
    <button className="btn-secondary" onClick={onNavigateHome}>Trang chủ</button>
  </section>;
}

export function SOSView({ onClose }: { onClose: () => void }) {
  const [location, setLocation] = useState('');
  const [busy, setBusy] = useState(false);
  return <section className={panel}>
    <h1 className="text-2xl font-bold">Trợ giúp khẩn cấp</h1>
    <p className="my-3">Gọi cấp cứu khi cần. Bạn cũng có thể soạn SMS, chọn người nhận và tự gửi từ ứng dụng nhắn tin.</p>
    <div className="flex flex-wrap gap-2 mb-3">
      <a className="btn-primary" href="tel:112">Gọi 112</a>
      <button className="btn-secondary" disabled={busy} onClick={() => {
        if (!navigator.geolocation) { setLocation('Chưa có tọa độ.'); return; }
        setBusy(true);
        navigator.geolocation.getCurrentPosition(({ coords }) => {
          setLocation(`${coords.latitude.toFixed(6)}, ${coords.longitude.toFixed(6)}`);
          setBusy(false);
        }, () => { setLocation('Chưa có tọa độ.'); setBusy(false); }, { timeout: 8000 });
      }}>{busy ? 'Đang định vị…' : 'Lấy vị trí'}</button>
      <a className="btn-secondary" href={`sms:?body=${encodeURIComponent(`Tôi cần trợ giúp. Vị trí: ${location || 'hãy điền địa điểm'}`)}`}>Soạn SMS</a>
      <button className="btn-secondary" onClick={onClose}>Trang chủ</button>
    </div>
    {location && <p role="status">{location}</p>}
  </section>;
}

async function post(path: string, payload: unknown, authenticated = false) {
  const response = await fetch(path, {
    method: 'POST', headers: {
      'Content-Type': 'application/json',
      ...(authenticated ? { Authorization: `Bearer ${localStorage.getItem('token') || ''}` } : {}),
    }, body: JSON.stringify(payload),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.message || 'Máy chủ chưa thể xử lý yêu cầu.');
  return data;
}

export function LoginView({ onLogin }: { onLogin: (user: SessionUser) => void }) {
  const [registering, setRegistering] = useState(false);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const payload = { username: String(form.get('username')).trim(), password: String(form.get('password')) };
    setBusy(true);
    setMessage('');
    try {
      if (registering) {
        await post('/api/auth/register', payload);
        setRegistering(false);
        setMessage('Đã đăng ký. Hãy đăng nhập.');
      } else {
        const data = await post('/api/auth/login', payload);
        localStorage.setItem('token', data.token);
        localStorage.setItem('user', JSON.stringify(data.user));
        onLogin(data.user);
      }
    } catch (error) { setMessage((error as Error).message); } finally { setBusy(false); }
  }
  return <form className={`${panel} space-y-4`} onSubmit={submit}>
    <h1 className="text-2xl font-bold">{registering ? 'Tạo tài khoản' : 'Đăng nhập'}</h1>
    <label className="block">Tên đăng nhập<input name="username" className="form-control" maxLength={128} required autoComplete="username" /></label>
    <label className="block">Mật khẩu<input name="password" className="form-control" type="password" minLength={registering ? 8 : 1} required autoComplete={registering ? 'new-password' : 'current-password'} /></label>
    <button className="btn-primary mr-2" disabled={busy}>{registering ? 'Đăng ký' : 'Đăng nhập'}</button>
    <button type="button" className="btn-secondary" disabled={busy} onClick={() => { setRegistering(value => !value); setMessage(''); }}>
      {registering ? 'Quay lại đăng nhập' : 'Tạo tài khoản'}
    </button>
    {message && <p role="status">{message}</p>}
  </form>;
}

export function OrderForm({ onClose, onSuccess }: { onClose: () => void; onSuccess: () => void }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  return <Dialog title="Đăng ký nhận vật phẩm" onClose={onClose}><form className="space-y-3" onSubmit={async event => {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const { productName, address, phone } = Object.fromEntries(fields);
    setBusy(true);
    try {
      await post('/api/orders', { productName, address, phone, quantity: Number(fields.get('quantity')) }, true);
      onSuccess();
      onClose();
    } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  }}>
    <label className="block">Tên vật phẩm<input className="form-control" name="productName" maxLength={120} required /></label>
    <label className="block">Số lượng<input className="form-control" name="quantity" type="number" defaultValue={1} min={1} max={20} required /></label>
    <label className="block">Địa chỉ nhận<input className="form-control" name="address" maxLength={250} required /></label>
    <label className="block">Điện thoại<input className="form-control" name="phone" type="tel" maxLength={18} required /></label>
    {error && <p role="alert">{error}</p>}
    <button className="btn-primary" disabled={busy}>Gửi đăng ký</button>
  </form></Dialog>;
}

export function OfflineReportsModal({ isOpen, onClose, onReportsChanged }: {
  isOpen: boolean; onClose: () => void; onReportsChanged: () => void;
}) {
  const [reports, setReports] = useState<EnvironmentalReport[]>([]);
  const [message, setMessage] = useState('');
  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    getOfflineReports().then(items => { if (active) setReports(items); })
      .catch(() => { if (active) setMessage('Không thể đọc bản nháp.'); });
    return () => { active = false; };
  }, [isOpen]);
  if (!isOpen) return null;
  return <Dialog title="Báo cáo trên thiết bị" onClose={onClose}>
    {message && <p role="status">{message}</p>}
    {!reports.length && <p>Không có bản nháp đang chờ.</p>}
    <ul className="space-y-3">{reports.map(report => <li key={report.id} className="flex justify-between gap-3">
      <span className="break-words min-w-0">{report.userDescription || report.description}</span>
      <button className="btn-secondary" onClick={async () => {
        if (!window.confirm('Xóa bản nháp này trên thiết bị?')) return;
        try {
          await deleteOfflineReport(report.id);
          setReports(items => items.filter(item => item.id !== report.id));
          onReportsChanged();
        } catch { setMessage('Không thể xóa bản nháp.'); }
      }}>Xóa</button>
    </li>)}</ul>
    <button className="btn-primary mt-3" onClick={() => { onReportsChanged(); onClose(); }}>Thử gửi lại</button>
  </Dialog>;
}

export function NotificationCenter({ notifications, onMarkAsRead, onMarkAllAsRead, onSelectReport }: {
  notifications: EnvironmentalNotification[]; onMarkAsRead: (id: number) => void;
  onMarkAllAsRead: () => void; onSelectReport: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  return <>
    <button className="btn-secondary px-3 py-2 whitespace-nowrap sm:px-6 sm:py-3" onClick={() => setOpen(true)}>Thông báo ({notifications.filter(n => !n.isRead).length})</button>
    {open && <Dialog title="Thông báo" onClose={() => setOpen(false)}>
      {!notifications.length && <p>Chưa có thông báo.</p>}
      {notifications.map(n => <button className="block underline my-3 text-left" key={n.id} onClick={() => {
        if (!n.isRead) onMarkAsRead(n.id);
        onSelectReport(n.reportId);
        setOpen(false);
      }}>{n.message}</button>)}
      {!!notifications.length && <button className="btn-secondary" onClick={onMarkAllAsRead}>Đánh dấu đã đọc tất cả</button>}
    </Dialog>}
  </>;
}

export function DashboardView({ user, reports, onSelectReport }: {
  user: SessionUser | null; reports: EnvironmentalReport[]; onSelectReport: (id: string) => void;
}) {
  return <section className={panel}>
    <h1 className="text-2xl font-bold">Bảng điều khiển</h1>
    <p className="my-3">{user?.organizationName || user?.username || 'Khách'}</p>
    <h2 className="font-bold mb-2">Báo cáo gần đây ({reports.length})</h2>
    {!reports.length && <p>Chưa có báo cáo hiển thị.</p>}
    <ReportRows reports={reports} onSelect={report => onSelectReport(report.id)} />
  </section>;
}

export function BottomNav({ onNavigate, isLoggedIn, onLogout }: {
  onNavigate: (view: 'home' | 'map' | 'form' | 'login' | 'dashboard') => void;
  isLoggedIn: boolean; onLogout: () => void; activeView: string; unreadNotificationsCount: number;
}) {
  return <nav aria-label="Điều hướng di động" className="fixed bottom-0 inset-x-0 z-40 bg-white border-t px-2 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] grid grid-flow-col auto-cols-fr text-sm md:hidden">
    <button onClick={() => onNavigate('home')}>Trang chủ</button>
    <button onClick={() => onNavigate('map')}>Bản đồ</button>
    <button onClick={() => onNavigate('form')}>Báo cáo</button>
    <button onClick={() => onNavigate(isLoggedIn ? 'dashboard' : 'login')}>{isLoggedIn ? 'Quản lý' : 'Đăng nhập'}</button>
    {isLoggedIn && <button onClick={onLogout}>Thoát</button>}
  </nav>;
}

function Toast({ item, onDismiss }: { item: ToastMessage; onDismiss: (id: number) => void }) {
  useEffect(() => {
    const timer = window.setTimeout(() => onDismiss(item.id), 5500);
    return () => window.clearTimeout(timer);
  }, [item.id, onDismiss]);
  return <button className="rounded-lg px-4 py-3 border shadow-sm bg-white text-slate-900 text-left" onClick={() => onDismiss(item.id)}>{item.message}</button>;
}

export function ToastContainer({ toasts, onDismiss }: { toasts: ToastMessage[]; onDismiss: (id: number) => void }) {
  return <div role="status" className="fixed top-2 right-2 left-2 sm:left-auto z-[80] flex flex-col gap-2">
    {toasts.slice(-3).map(item => <Toast item={item} key={item.id} onDismiss={onDismiss} />)}
  </div>;
}

export function FloatingAIAssistant({ isOpen, onToggle, messages, isLoading, onSubmit, onClearChat }: {
  isOpen: boolean; onToggle: () => void; messages: ChatMessage[]; isLoading: boolean;
  onSubmit: (content: string) => void; onClearChat: () => void;
}) {
  const [question, setQuestion] = useState('');
  if (!isOpen) return <button className="btn-primary fixed bottom-[calc(4rem+env(safe-area-inset-bottom))] right-3 z-50 md:bottom-3" onClick={onToggle}>Trợ lý AI</button>;
  return <Dialog title="Trợ lý AI Xanh" onClose={onToggle}>
    <p className="text-sm text-slate-700">Câu hỏi được gửi tới nhà cung cấp AI. Tránh nhập dữ liệu cá nhân.</p>
    <div className="max-h-60 overflow-auto space-y-2 py-3" aria-live="polite">
      {messages.map((message, index) => <p key={index} className={`break-words rounded-lg p-2 ${message.role === 'user' ? 'bg-brand-100' : 'bg-slate-100'}`}>{message.content}</p>)}
    </div>
    <form onSubmit={event => {
      event.preventDefault();
      if (question.trim() && !isLoading) { onSubmit(question.trim()); setQuestion(''); }
    }}>
      <label>Câu hỏi<input className="form-control" maxLength={1000} required value={question} onChange={event => setQuestion(event.target.value)} /></label>
      <button className="btn-primary mt-3 mr-2" disabled={isLoading}>{isLoading ? 'Đang trả lời…' : 'Gửi'}</button>
      <button type="button" className="btn-secondary" disabled={isLoading} onClick={onClearChat}>Xóa hội thoại</button>
    </form>
  </Dialog>;
}
