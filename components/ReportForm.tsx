import { useState, type FormEvent } from 'react';
import type { AIAnalysis } from '../types';
import { attachmentTypes } from '../reportAttachments';

const issueTypes = ['Xả rác không đúng nơi quy định', 'Ngập lụt', 'Sạt lở đất', 'Cần chăm sóc cây xanh', 'Khác'] as const;

interface Props {
  onSubmit: (file: File | null, description: string, coords: { latitude: number; longitude: number }, assessment: AIAnalysis) => Promise<void>;
  onCancel: () => void;
  isLoading: boolean;
  isOnline: boolean;
  error: string | null;
}

export default function ReportForm({ onSubmit, onCancel, isLoading, isOnline, error }: Props) {
  const [description, setDescription] = useState('');
  const [type, setType] = useState<AIAnalysis['issueType']>('Khác');
  const [file, setFile] = useState<File | null>(null);
  const [latitude, setLatitude] = useState('');
  const [longitude, setLongitude] = useState('');
  const [localError, setLocalError] = useState('');
  const [locating, setLocating] = useState(false);
  function locate() {
    if (!navigator.geolocation) {
      setLocalError('Hãy nhập tọa độ thủ công.');
      return;
    }
    setLocating(true);
    setLocalError('');
    navigator.geolocation.getCurrentPosition(({ coords }) => {
      setLatitude(coords.latitude.toFixed(6));
      setLongitude(coords.longitude.toFixed(6));
      setLocating(false);
    }, () => {
      setLocalError('Chưa lấy được vị trí. Hãy nhập tọa độ thủ công.');
      setLocating(false);
    }, { timeout: 8000 });
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (isLoading) return;
    const lat = Number(latitude.replace(',', '.')), lng = Number(longitude.replace(',', '.'));
    if (!description.trim() || !latitude.trim() || !longitude.trim() || !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
      setLocalError('Hãy nhập mô tả và tọa độ hợp lệ.');
      return;
    }
    setLocalError('');
    await onSubmit(file, description.trim(), { latitude: lat, longitude: lng }, {
      issueType: type, description: description.trim(), priority: 'Trung bình',
      solution: 'Chờ xác minh.', isIssuePresent: false,
    });
  }
  return (
    <form onSubmit={submit} className="glass-card w-full max-w-2xl mx-auto p-5 sm:p-8 my-5 space-y-4">
      <h1 className="text-2xl font-bold">Báo cáo sự cố</h1>
      <label className="block">Loại sự cố
        <select className="form-control" value={type} onChange={e => setType(e.target.value as AIAnalysis['issueType'])}>{issueTypes.map(item => <option key={item}>{item}</option>)}</select>
      </label>
      <label className="block">Mô tả
        <textarea className="form-control" required maxLength={1500} rows={4} value={description} onChange={e => setDescription(e.target.value)} />
      </label>
      <p className="text-sm text-slate-600">Mô tả, tọa độ và tệp đính kèm sẽ hiển thị trên bản đồ công khai. Chỉ nhập thông tin cần thiết về sự cố.</p>
      <div className="grid grid-cols-2 gap-3">
        <label>Vĩ độ<input className="form-control" required inputMode="decimal" value={latitude} onChange={e => setLatitude(e.target.value)} /></label>
        <label>Kinh độ<input className="form-control" required inputMode="decimal" value={longitude} onChange={e => setLongitude(e.target.value)} /></label>
      </div>
      <button type="button" className="btn-secondary" onClick={locate} disabled={locating}>{locating ? 'Đang định vị…' : 'Dùng vị trí thiết bị'}</button>
      <label className="block">Ảnh hoặc video (tùy chọn)
        <input className="form-control" type="file" accept={attachmentTypes.join(',')} onChange={e => setFile(e.target.files?.[0] ?? null)} />
      </label>
      {(localError || error) && <p role="alert" className="text-red-700">{localError || error}</p>}
      <div className="flex flex-wrap gap-3">
        <button className="btn-primary" disabled={isLoading || locating}>{isLoading ? 'Đang xử lý…' : isOnline ? 'Gửi báo cáo' : 'Lưu bản nháp'}</button>
        <button type="button" className="btn-secondary" onClick={onCancel}>Quay lại</button>
      </div>
    </form>
  );
}
