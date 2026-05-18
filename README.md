# 🌿 DA NANG GREEN — Giám sát Môi trường bằng AI

Nền tảng giám sát môi trường hợp nhất cho Đà Nẵng và Quảng Nam. Người dân chụp ảnh sự cố → AI phân tích tự động → chính quyền xử lý.

---

## 🚀 Chạy local (5 phút)

### Bước 1 — Cài đặt
```bash
npm install --ignore-scripts
```

### Bước 2 — Tạo file `.env.local`
```bash
cp .env.local.example .env.local
```
Điền `GEMINI_API_KEY` vào file (lấy miễn phí tại https://aistudio.google.com/apikey)

### Bước 3 — Chạy
Mở **2 terminal**:

**Terminal 1 — Backend:**
```bash
npm run dev:server
```

**Terminal 2 — Frontend:**
```bash
npm run dev:client
```

Truy cập: **http://localhost:5173**

---

## 🔑 Tài khoản mặc định

| Email | Mật khẩu | Vai trò |
|---|---|---|
| admin@dananggreen.vn | 123456 | Quản trị viên |
| quanly@dananggreen.vn | 123456 | Quản lý phòng ban |
| nguoidan1@gmail.com | 123456 | Công dân |

---

## 🌐 Deploy lên Render (miễn phí)

1. Đẩy code lên GitHub
2. Vào https://render.com → **New Web Service** → chọn repo
3. Render tự đọc `render.yaml` và cấu hình tự động
4. Thêm biến môi trường `GEMINI_API_KEY` trong Dashboard
5. Deploy! ✅

---

## ⚙️ Biến môi trường

| Biến | Bắt buộc | Mô tả |
|---|---|---|
| `GEMINI_API_KEY` | ✅ | Google Gemini AI key |
| `JWT_SECRET` | ✅ (tự tạo) | Khóa bí mật JWT |
| `PORT` | ❌ | Cổng server (mặc định 3000) |
| `VITE_SUPABASE_URL` | ❌ | URL Supabase (cloud DB) |
| `VITE_SUPABASE_ANON_KEY` | ❌ | Anon key Supabase |

---

## 📁 Cấu trúc dự án

```
├── App.tsx              # Root component, routing
├── server.ts            # Express API + WebSocket
├── database.ts          # SQLite schema & seed
├── firebase.ts          # Firebase config (tùy chọn)
├── components/          # React UI components
├── services/            # Gemini AI, Supabase, Offline
├── types.ts             # TypeScript types
├── vite.config.ts       # Vite config + proxy
├── render.yaml          # Render deployment config
└── supabase_schema.sql  # Cloud DB schema
```

---

## 🗄️ Database

- **Local:** SQLite tự động tạo `danang_green.db`
- **Cloud:** Supabase — chạy `supabase_schema.sql` trong SQL Editor
