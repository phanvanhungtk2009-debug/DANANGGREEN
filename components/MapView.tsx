import { useEffect } from 'react';
import { MapContainer, CircleMarker, TileLayer, Tooltip, useMap, useMapEvents } from 'react-leaflet';
import type { LatLng } from 'leaflet';
import type { EnvironmentalPOI, EnvironmentalReport } from '../types';

interface Props {
  reports: EnvironmentalReport[];
  pois?: EnvironmentalPOI[];
  initialViewState: { center: [number, number]; zoom: number };
  onViewChange?: (center: LatLng, zoom: number) => void;
  onSelectReport: (report: EnvironmentalReport) => void;
  onNavigateHome: () => void;
  focus?: [number, number] | null;
  onFocusHandled?: () => void;
  onStartNewReport: () => void;
}

function ViewEvents({ onViewChange }: Pick<Props, 'onViewChange'>) {
  const map = useMapEvents({ moveend: () => onViewChange?.(map.getCenter(), map.getZoom()) });
  return null;
}

function FocusReport({ focus, onFocusHandled }: Pick<Props, 'focus' | 'onFocusHandled'>) {
  const map = useMap();
  useEffect(() => {
    if (!focus) return;
    map.setView(focus, Math.max(14, map.getZoom()));
    onFocusHandled?.();
  }, [focus, map, onFocusHandled]);
  return null;
}

const colors = { 'Báo cáo mới': '#be123c', 'Đang xử lý': '#b45309', 'Đã xử lý': '#047857' };

export default function MapView({ reports, pois = [], initialViewState, onViewChange, onSelectReport, onNavigateHome, onStartNewReport, focus, onFocusHandled }: Props) {
  const validReports = reports.filter(r =>
    Number.isFinite(r.latitude) && Math.abs(r.latitude) <= 90 &&
    Number.isFinite(r.longitude) && Math.abs(r.longitude) <= 180);
  return (
    <section className="container mx-auto px-4 py-5">
      <div className="flex gap-3 mb-4 flex-wrap">
        <button className="btn-secondary" onClick={onNavigateHome}>Trang chủ</button>
        <button className="btn-primary" onClick={onStartNewReport}>Báo cáo mới</button>
      </div>
      <h1 className="text-2xl font-bold mb-3">{pois.length ? 'Bản đồ xanh' : 'Bản đồ sự cố'}</h1>
      {pois.length > 0 && <p className="mb-3">Điểm màu xanh dương là địa điểm tham khảo. Thông tin có thể thay đổi.</p>}
      <MapContainer center={initialViewState.center} zoom={initialViewState.zoom} className="isolate min-h-80" style={{ height: '58dvh' }}>
        <TileLayer url="https://tile.openstreetmap.org/{z}/{x}/{y}.png" attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' />
        <ViewEvents onViewChange={onViewChange} />
        <FocusReport focus={focus} onFocusHandled={onFocusHandled} />
        {validReports.map(report => (
          <CircleMarker key={report.id} center={[report.latitude, report.longitude]} radius={9}
            pathOptions={{ color: colors[report.status] ?? '#475569', fillOpacity: 0.8 }}
            eventHandlers={{ click: () => onSelectReport(report) }}>
            <Tooltip>{report.aiAnalysis?.issueType || 'Báo cáo môi trường'}</Tooltip>
          </CircleMarker>
        ))}
        {pois.map(poi => (
          <CircleMarker key={poi.id} center={[poi.latitude, poi.longitude]} radius={7} pathOptions={{ color: '#1d4ed8' }}>
            <Tooltip>{poi.name}</Tooltip>
          </CircleMarker>
        ))}
      </MapContainer>
      <p className="sr-only">Danh sách dưới đây hỗ trợ mở điểm báo cáo bằng bàn phím.</p>
      {validReports.map(report => (
        <button key={report.id} onClick={() => onSelectReport(report)} className="block underline my-2">
          {report.aiAnalysis?.issueType || 'Báo cáo môi trường'} · {report.area || report.status}
        </button>
      ))}
    </section>
  );
}
