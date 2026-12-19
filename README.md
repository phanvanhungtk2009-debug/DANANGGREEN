# Da Nang Green

Nền tảng cộng đồng báo cáo sự cố môi trường, định vị trên bản đồ và theo dõi trạng thái xử lý.

## Trạng thái mã nguồn

Bản triển khai dùng mã của chính DANANGGREEN. Các màn hình và dịch vụ còn thiếu đã được viết lại từ luồng hiện có. Giao diện gửi báo cáo, hiển thị điểm ghim, lưu bản nháp, đăng nhập và trợ lý chat được đưa vào bản dựng Vite.

## Kiểm tra cục bộ

Dùng Node.js 24 và npm. Chạy `npm ci` rồi `npm test`. Bài kiểm tra API dùng SQLite tạm, không truy cập cơ sở dữ liệu thật. Chạy `npm run lint`, `npm run build` và `npm run dev`.

Sao chép `.env.example` thành `.env.local`. Dùng `JWT_SECRET` ngẫu nhiên tối thiểu 32 ký tự. Cấu hình `SUPABASE_URL` và `SUPABASE_SECRET_KEY` cùng nhau để dùng Supabase. Khi không có cả hai, máy chủ chạy độc lập sử dụng SQLite cục bộ. Vercel yêu cầu Supabase cho các API dữ liệu. Sau khi tạo schema, chạy thêm `supabase_report_notifications.sql` để bật ghi báo cáo và thông báo trong cùng giao dịch. Phiên JWT cũ cần đăng nhập lại nếu đổi JWT_SECRET.

Tài khoản tạo qua API công khai luôn có vai trò công dân. Cấp vai trò quản trị từ quy trình quản lý dữ liệu đáng tin cậy và kiểm tra lại tài khoản demo cũ trước khi phát hành. Tài khoản cấp phường cần mô hình phân quyền đến phường trước khi được cấp chức năng đổi trạng thái.

## Checklist GitHub → Vercel

- [ ] Xác nhận `npm ci`, `npm test`, `npm run lint` và `npm run build` đều đạt.
- [ ] Tạo cơ sở dữ liệu Preview riêng. Sao lưu trước khi chạy `supabase_schema.sql` trên database hiện có. Chạy `supabase_report_notifications.sql` sau khi xác nhận schema. Kiểm tra quyền thực tế và tạo báo cáo thử trên Preview trước khi áp dụng migration cho Production.
- [ ] Trong Vercel, chọn **Add New → Project**, nhập repo GitHub `phanvanhungtk2009-debug/DANANGGREEN`. Dùng Root Directory ở gốc repo, Framework Preset **Vite**, Node.js **24.x**, Install Command `npm ci`, Build Command `npm run lint && npm test && npm run build`, Output Directory `dist`.
- [ ] Đặt `JWT_SECRET` riêng cho từng môi trường. Production dùng `SUPABASE_URL` và `SUPABASE_SECRET_KEY`. Trong Vercel Preview, đặt `DNG_PREVIEW_SUPABASE_URL` và `DNG_PREVIEW_SUPABASE_SECRET_KEY` của dự án Supabase riêng ở phạm vi Preview, giới hạn theo nhánh khi có thể. Preview sẽ trả 503 cho API dữ liệu nếu cả hai biến riêng chưa được cấu hình. `EXTERNAL_MODEL_API_URL` và `EXTERNAL_MODEL_API_KEY` chỉ cần khi dùng mô hình ngoài. Cấu hình một trong hai khóa `OPENAI_API_KEY` hoặc `GEMINI_API_KEY` khi cần bật trợ lý chat. Chỉ khai báo khóa ở phía máy chủ. Dùng Supabase riêng cho Preview và Production.
- [ ] Kiểm tra tải trang, `GET /api/health`, HTTP 404 của API, đăng nhập, quyền cập nhật báo cáo và luồng ảnh → báo cáo → điểm ghim trên Preview. Kiểm tra `/api/health` trả `ready: true`, tạo báo cáo có ảnh, nhận thông báo bằng tài khoản xử lý và gửi lại cùng mã báo cáo. Kiểm tra API khi mất Supabase và khi tải tệp vượt giới hạn.
- [ ] Kiểm tra **Settings → Environments → Production → Branch Tracking** là `main`. Bật bảo vệ nhánh và yêu cầu kiểm tra đạt trước khi merge. Tích hợp Git của Vercel sẽ tạo Production Deployment cho cập nhật vào `main`. Kiểm tra thông tin build và smoke test lại trước khi thông báo phát hành.

## Cấu hình vận hành

Frontend làm mới báo cáo và thông báo nghiệp vụ mỗi 30 giây khi tab hiển thị. Bản đồ tải tối đa 50 báo cáo gần đây và tải tệp Base64 khi mở chi tiết. Tệp mới tối đa 2,5 MB sau xử lý. Bản nháp nằm trong IndexedDB và được thử gửi lại khi kết nối trở lại hoặc trong lúc tab hiển thị. Vercel chuyển toàn bộ `/api/:path*` vào Function `api/router.ts` và `server.ts` vẫn có thể chạy độc lập khi phát triển.
