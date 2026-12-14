# Da Nang Green

Nền tảng cộng đồng báo cáo sự cố môi trường, định vị trên bản đồ và theo dõi trạng thái xử lý.

## Trạng thái mã nguồn

Nhánh sửa này dựa trên `phanvanhungtk2009-debug/DANANGGREEN@5c3e9c7`. Bản gốc thiếu `components/` và ba dịch vụ frontend `services/geminiService`, `services/offlineService`, `services/locationUtils`. Các tệp này cần được bổ sung từ chính dự án DANANGGREEN để lint và build frontend chạy được. `services/supabaseClient.ts` đã được phục hồi cho backend bằng cấu hình máy chủ.

## Kiểm tra cục bộ

Dùng Node.js 24 và npm. Chạy `npm ci` rồi `npm test`. Bài kiểm tra API dùng SQLite tạm, không truy cập cơ sở dữ liệu thật. Sau khi có đủ mã nguồn, chạy `npm run lint`, `npm run build` và `npm run dev`.

Sao chép `.env.example` thành `.env.local`. Dùng `JWT_SECRET` ngẫu nhiên tối thiểu 32 ký tự. Cấu hình `SUPABASE_URL` và `SUPABASE_SECRET_KEY` cùng nhau để dùng Supabase. Khi không có cả hai, máy chủ chạy độc lập sử dụng SQLite cục bộ. Vercel yêu cầu Supabase cho các API dữ liệu. Phiên JWT cũ cần đăng nhập lại sau khi nâng cấp.

Tài khoản tạo qua API công khai luôn có vai trò công dân. Cấp vai trò quản trị từ quy trình quản lý dữ liệu đáng tin cậy và kiểm tra lại tài khoản demo cũ trước khi phát hành. Tài khoản cấp phường cần mô hình phân quyền đến phường trước khi được cấp chức năng đổi trạng thái.

## Checklist GitHub → Vercel

- [ ] Bổ sung các tệp nguồn còn thiếu vào chính repo DANANGGREEN. Xác nhận `npm ci`, `npm test`, `npm run lint` và `npm run build` đều đạt. Rà soát lại dependency của các tệp được bổ sung, đặc biệt trình đọc bảng tính.
- [ ] Tạo cơ sở dữ liệu Preview riêng. Sao lưu trước khi chạy `supabase_schema.sql` trên database hiện có. SQL cập nhật tên cột, gỡ các policy công khai cũ và dùng Data API từ backend. Kiểm tra quyền thực tế trên Preview trước khi áp dụng cho Production.
- [ ] Trong Vercel, chọn **Add New → Project**, nhập repo GitHub `phanvanhungtk2009-debug/DANANGGREEN`. Dùng Root Directory ở gốc repo, Framework Preset **Vite**, Node.js **24.x**, Install Command `npm ci`, Build Command `npm run lint && npm run build`, Output Directory `dist`.
- [ ] Đặt `JWT_SECRET`, `SUPABASE_URL`, `SUPABASE_SECRET_KEY` cho từng môi trường. `EXTERNAL_MODEL_API_URL` và `EXTERNAL_MODEL_API_KEY` chỉ cần khi dùng mô hình ngoài. Khóa Gemini/OpenAI là biến máy chủ. Kích hoạt chúng sau khi kiểm tra mã AI được khôi phục. Các biến Firebase Web có tiền tố `VITE_` được đóng gói vào frontend.
- [ ] Khi đã bổ sung mã và kiểm thử thành công, dùng nhánh khác cho Preview hoặc bỏ mục tắt deployment của nhánh sửa trong `vercel.json`. Kiểm tra tải trang, `GET /api/health`, HTTP 404 của API, đăng nhập, quyền cập nhật báo cáo và luồng ảnh → báo cáo → điểm ghim trên Preview. Kiểm tra API khi mất Supabase và khi tải tệp vượt giới hạn.
- [ ] Kiểm tra **Settings → Environments → Production → Branch Tracking** là `main`. Bật bảo vệ nhánh và yêu cầu kiểm tra đạt trước khi merge. Tích hợp Git của Vercel sẽ tạo Production Deployment cho cập nhật vào `main`. Kiểm tra thông tin build và smoke test lại trước khi thông báo phát hành.

## Cấu hình vận hành

Frontend dùng polling 30 giây ở tab đang mở. Tệp đính kèm dạng Base64 hiện vẫn thuộc luồng cũ. Cần chuyển sang object storage và thêm phân trang trước khi mở rộng sử dụng. `api/[...path].ts` là entry point Function và `server.ts` vẫn có thể chạy độc lập khi phát triển. Chưa kiểm tra deployment Vercel thật trên nhánh này vì frontend thiếu nguồn.
