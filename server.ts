import express from 'express';
import cors from 'cors';
import { WebSocketServer, WebSocket } from 'ws';
import http from 'http';
import path from 'path';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { getDb, initDb } from './database.js';
import { supabase } from './services/supabaseClient.js';
import { answerEnvironmentQuestion, assistantConfigured } from './services/assistantServer.js';

const PORT = parseInt(process.env.PORT || "3000", 10);
const JWT_SECRET = process.env.JWT_SECRET?.trim();
const jwtIssuer = 'dananggreen';
const isVercel = Boolean(process.env.VERCEL);
function fitReportPayload<T extends { mediaUrl?: unknown }>(records: T[]): T[] {
  let mediaBudget = 2_000_000;
  return records.map(report => {
    const size = typeof report.mediaUrl === 'string' ? Buffer.byteLength(report.mediaUrl) : 0;
    if (size > mediaBudget) return { ...report, mediaUrl: '' };
    mediaBudget -= size;
    return report;
  });
}

const allowedStatuses = ['Báo cáo mới', 'Đang xử lý', 'Đã xử lý'];
const staffRoles = ['admin', 'environment_department', 'district_manager', 'ward_manager', 'department_manager'];
type Session = { id: number; username: string; role: string; area?: string };

// Global state for Supabase backoff to avoid log spam on connection errors
let supabaseBackoffUntil = 0;
const SUPABASE_BACKOFF_DURATION = 60000; // 1 minute backoff

const shouldTrySupabase = () => {
  return !!(supabase && Date.now() > supabaseBackoffUntil);
};

const handleSupabaseError = (error: any, method: string, url: string) => {
  if (!error) return;
  
  // Silence "Table not found" errors as they are expected before initial setup
  const isTableNotFound = error.code === '42P01' || (error.message && error.message.includes('Could not find the table'));
  if (!isTableNotFound) {
    const errorMessage = error.message || String(error);
    
    if (errorMessage.includes('ENOTFOUND') || errorMessage.includes('fetch failed')) {
      console.warn(`Supabase Connection Error [${method} ${url}]: DNS lookup failed for "${process.env.SUPABASE_URL}". This usually means the URL is incorrect or the project is deleted. Backing off for 1 min.`);
      supabaseBackoffUntil = Date.now() + SUPABASE_BACKOFF_DURATION;
    } else {
      console.warn(`Supabase fetch failed [${method} ${url}]:`, errorMessage);
    }
  }
};

function limitRequests(maxRequests: number): express.RequestHandler {
  const counts = new Map<string, number>();
  let resetAt = Date.now() + 60_000;

  return (req, res, next) => {
    const now = Date.now();
    if (now >= resetAt) {
      counts.clear();
      resetAt = now + 60_000;
    }
    const key = req.ip ?? req.socket.remoteAddress ?? 'unknown';
    const count = counts.get(key) || 0;
    if (count >= maxRequests || (!count && counts.size >= 10_000)) {
      res.setHeader('Retry-After', String(Math.ceil((resetAt - now) / 1000)));
      res.status(429).json({ message: 'Bạn gửi quá nhiều yêu cầu. Vui lòng thử lại sau.' });
      return;
    }
    counts.set(key, count + 1);
    next();
  };
}

const requireSession: express.RequestHandler = (req, res, next) => {
  if (!JWT_SECRET || JWT_SECRET.length < 32) {
    res.status(503).json({ message: 'Máy chủ chưa cấu hình xác thực.' });
    return;
  }
  try {
    const token = req.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1];
    const session = token && jwt.verify(token, JWT_SECRET, { issuer: jwtIssuer, algorithms: ['HS256'] });
    if (typeof session !== 'object' || !Number.isSafeInteger(session.id) || typeof session.username !== 'string') {
      res.status(401).json({ message: 'Phiên đăng nhập không hợp lệ.' });
      return;
    }
    res.locals.session = session as Session;
    next();
  } catch {
    res.status(401).json({ message: 'Phiên đăng nhập không hợp lệ.' });
  }
};

async function requireStaff(_req: express.Request, res: express.Response, next: express.NextFunction) {
  const session = res.locals.session as Session;
  const result = supabase
    ? await supabase.from('users').select('id, username, role, area, status')
      .eq('id', session.id).eq('username', session.username).maybeSingle()
    : { data: getDb().prepare('SELECT id, username, role, area, status FROM users WHERE id = ? AND username = ?')
        .get(session.id, session.username) as (Session & { status: string }) | undefined, error: null };
  if (result.error) return res.status(503).json({ message: 'Không thể xác minh quyền lúc này.' });
  if (!result.data || result.data.status !== 'active' || !staffRoles.includes(result.data.role)) {
    return res.status(403).json({ message: 'Tài khoản không có quyền xử lý báo cáo.' });
  }
  res.locals.staff = result.data;
  next();
}

const requireAdministrator: express.RequestHandler = (_req, res, next) => {
  const staff = res.locals.staff as Session;
  if (!['admin', 'environment_department'].includes(staff.role)) {
    res.status(403).json({ message: 'Cần quyền quản trị.' });
    return;
  }
  next();
};

async function startServer() {
  console.log('Initializing startServer()...');
  const app = express();
  const server = http.createServer(app);
  const wss = isVercel ? null : new WebSocketServer({ server });

  if (!supabase && !isVercel) initDb();

  app.disable('x-powered-by');
  if (isVercel) app.set('trust proxy', 1);
  if (process.env.ALLOWED_ORIGIN) app.use(cors({ origin: process.env.ALLOWED_ORIGIN }));
  app.use('/api', (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  app.use('/api', express.json({ limit: '4mb' }));
  app.use('/api', (req, res, next) => {
    if (isVercel && !supabase && !['/health', '/assistant'].includes(req.path)) {
      return res.status(503).json({ message: 'Chưa cấu hình Supabase cho máy chủ.' });
    }
    next();
  });

  // Performance Logging Middleware
  app.use((req, res, next) => {
    const start = Date.now();
    res.on('finish', () => {
      const duration = Date.now() - start;
      console.log(`[${new Date().toISOString()}] ${req.method} ${req.url} ${res.statusCode} - ${duration}ms`);
    });
    next();
  });

  // WebSocket handling
  wss?.on('connection', (ws) => {
    console.log('Client connected to WebSocket');
    ws.on('close', () => console.log('Client disconnected'));
  });

  const broadcast = (data: any) => {
    wss?.clients.forEach((client) => {
      if (client.readyState === WebSocket.OPEN) {
        client.send(JSON.stringify(data));
      }
    });
  };

  // Helper: Create notifications for authorities
  const createNotificationsForReport = async (report: any) => {
    try {
      const { id: reportId, area, aiAnalysis, priority } = report;
      const issueType = aiAnalysis?.issueType || report.issueType;
      const reportPriority = aiAnalysis?.priority || report.priority;

      let authorities: any[] = [];

      // Try Supabase first
      if (supabase) {
        try {
          const { data, error } = await supabase
            .from('users')
            .select('id, username, email, phone')
            .neq('role', 'citizen')
            .or(`area.eq.${area},area.eq.All`);
          
          if (!error && data) {
            authorities = data;
          }
        } catch (err) {}
      }

      // Fallback to SQLite if no authorities found or Supabase failed
      if (authorities.length === 0) {
        authorities = getDb().prepare(`
          SELECT id, username, email, phone FROM users 
          WHERE role NOT IN ('citizen') 
          AND (area = ? OR area = 'All')
        `).all(area) as any[];
      }

      const message = `Báo cáo mới: ${issueType} tại ${area}. Mức độ ưu tiên: ${reportPriority}.`;

      for (const auth of authorities) {
        // Save to Supabase if possible
        if (supabase) {
          try {
            await supabase.from('notifications').insert([{
              userId: auth.id,
              reportId,
              message,
              type: 'new_report',
              isRead: 0
            }]);
          } catch (err) {}
        }

        // Save to SQLite
        if (!supabase) try {
          getDb().prepare(`
            INSERT INTO notifications (userId, reportId, message, type, isRead)
            VALUES (?, ?, ?, ?, 0)
          `).run(auth.id, reportId, message, 'new_report');
        } catch (err) {}
        

      }
    } catch (error) {
      console.error('Error creating notifications:', error);
    }
  };

  // --- API Routes ---
  
  app.post('/api/assistant', limitRequests(12), async (req, res) => {
    const question = typeof req.body?.question === 'string' ? req.body.question.trim() : '';
    if (!question || question.length > 1000) return res.status(400).json({ message: 'Nhập câu hỏi tối đa 1.000 ký tự.' });
    if (!assistantConfigured()) return res.status(503).json({ message: 'Trợ lý AI chưa được cấu hình trên máy chủ.' });
    try {
      res.json({ text: await answerEnvironmentQuestion(question) });
    } catch {
      res.status(502).json({ message: 'Nhà cung cấp AI tạm thời không khả dụng.' });
    }
  });

  // Supabase Reset Backoff
  app.post('/api/supabase/reset-backoff', requireSession, requireStaff, requireAdministrator, (_req, res) => {
    supabaseBackoffUntil = 0;
    console.log('Supabase backoff reset by user.');
    res.json({ message: 'Supabase backoff reset' });
  });

  // Health check for Vercel and Supabase
  app.get('/api/health', async (req, res) => {
    const status: any = {
      server: 'ok',
      sqlite: supabase || isVercel ? 'disabled' : 'connected',
      supabase: 'not_configured'
    };

    if (supabase) {
      if (Date.now() < supabaseBackoffUntil) {
        status.supabase = 'backing_off';
        status.supabaseError = 'DNS lookup failed recently. Backing off to prevent log spam.';
        status.supabaseAdvice = 'Lỗi kết nối DNS. Vui lòng kiểm tra lại SUPABASE_URL trong phần Settings và nhấn "Thử lại".';
      } else {
        try {
          const { error } = await supabase.from('reports').select('id').limit(1);
          if (error) {
            status.supabase = 'error';
            status.supabaseError = 'Database query failed.';
            if (error.message.includes('Could not find the table')) {
              status.supabaseAdvice = 'Bạn cần chạy lệnh SQL để tạo bảng "reports" trên Supabase.';
            } else if (error.message.includes('ENOTFOUND') || error.message.includes('fetch failed')) {
              status.supabaseAdvice = 'Lỗi kết nối DNS. Vui lòng kiểm tra lại SUPABASE_URL trong phần Settings.';
              supabaseBackoffUntil = Date.now() + SUPABASE_BACKOFF_DURATION;
            }
          } else {
            status.supabase = 'connected';
          }
        } catch (err: any) {
          status.supabase = 'exception';
          const errMsg = err.message || String(err);
          status.supabaseError = 'Database unavailable.';
          if (errMsg.includes('ENOTFOUND')) {
            status.supabaseAdvice = 'Không tìm thấy địa chỉ máy chủ Supabase (DNS Error). Kiểm tra lại URL.';
            supabaseBackoffUntil = Date.now() + SUPABASE_BACKOFF_DURATION;
          }
        }
      }
    }

    res.json(status);
  });

  // Auth Login
  const limitAuth = limitRequests(20);
  app.post('/api/auth/login', limitAuth, async (req, res) => {
    try {
      const { username, password } = req.body;
      if (!JWT_SECRET || JWT_SECRET.length < 32) {
        return res.status(503).json({ message: 'Máy chủ chưa cấu hình xác thực.' });
      }
      
      if (typeof username !== 'string' || !username.trim() || username.length > 128 || typeof password !== 'string' || Buffer.byteLength(password) > 72) {
        return res.status(400).json({ message: 'Vui lòng nhập đầy đủ tên đăng nhập và mật khẩu' });
      }
      
      let user: any = null;

      // Try Supabase first
      if (supabase) {
        const { data, error } = await supabase
          .from('users')
          .select('*')
          .eq('username', username)
          .single();
        
        if (!error && data) {
          user = data;
        } else if (error && !(error.code === '42P01' || error.message?.includes('Could not find the table'))) {
          console.warn('Supabase login check failed:', error.message);
        }
      }

      // Fallback to SQLite
      if (!user) {
        user = getDb().prepare('SELECT * FROM users WHERE username = ?').get(username) as any;
      }

      if (!user) {
        return res.status(401).json({ message: 'Tên đăng nhập hoặc mật khẩu không đúng' });
      }

      if (user.status !== 'active' || password.length < 8 || !await bcrypt.compare(password, user.password)) {
        return res.status(401).json({ message: 'Tên đăng nhập hoặc mật khẩu không đúng' });
      }

      const token = jwt.sign({ id: user.id, username: user.username, role: user.role, area: user.area }, JWT_SECRET, { expiresIn: '8h', issuer: jwtIssuer, algorithm: 'HS256' });
      res.json({ token, user: { id: user.id, username: user.username, role: user.role, area: user.area, organizationName: user.organizationName } });
    } catch (error) {
      console.error('Login error:', error);
      res.status(500).json({ message: 'Lỗi hệ thống khi đăng nhập' });
    }
  });

  // Auth Register
  app.post('/api/auth/register', limitAuth, async (req, res) => {
    try {
      const { username, password, area, organizationName } = req.body ?? {};
      const role = 'citizen';
      
      // Validate input
      if (typeof username !== 'string' || !username.trim() || username.length > 128 ||
          typeof password !== 'string' || Buffer.byteLength(password) > 72) {
          return res.status(400).json({ 
              message: 'Thiếu thông tin bắt buộc: username, password'
          });
      }

      if (password.length < 8) {
          return res.status(400).json({ 
              message: 'Mật khẩu phải có ít nhất 8 ký tự' 
          });
      }

      const hashedPassword = await bcrypt.hash(password, 10);

      // Try Supabase first
      if (supabase) {
        try {
          // Check if user exists in Supabase
          const { data: existingUser } = await supabase
            .from('users')
            .select('username')
            .eq('username', username)
            .single();
          
          if (existingUser) {
            return res.status(400).json({ message: 'Tên đăng nhập đã tồn tại (Supabase)' });
          }

          const { error } = await supabase
            .from('users')
            .insert([{
              username,
              password: hashedPassword,
              role,
              area,
              organizationName,
              status: 'active'
            }]);
          
          if (!error) {
            return res.status(201).json({ message: 'Đăng ký tài khoản thành công (Supabase). Bạn có thể đăng nhập ngay.' });
          }
          
          const isTableNotFound = error.code === '42P01' || error.message?.includes('Could not find the table');
          if (!isTableNotFound) {
            console.warn('Supabase register failed, falling back to SQLite:', error.message || error);
          }
        } catch (err: any) {
          if (!err.message?.includes('Could not find the table')) {
            console.error('Supabase error during registration:', err.message || err);
          }
        }
      }

      // Check if user exists in SQLite
      const existingUser = getDb().prepare('SELECT * FROM users WHERE username = ?').get(username);
      if (existingUser) {
        return res.status(400).json({ message: 'Tên đăng nhập đã tồn tại (SQLite)' });
      }

      const stmt = getDb().prepare(`
        INSERT INTO users (username, password, role, area, organizationName, status)
        VALUES (?, ?, ?, ?, ?, ?)
      `);
      
      stmt.run(username, hashedPassword, role, area, organizationName, 'active');

      res.status(201).json({ message: 'Đăng ký tài khoản thành công (SQLite). Bạn có thể đăng nhập ngay.' });
    } catch (error) {
      console.error('Registration error:', error);
      res.status(500).json({ message: 'Lỗi hệ thống khi đăng ký' });
    }
  });

let supabaseTableErrorLogged = false;

  // Auth Bulk Register
  app.post('/api/auth/bulk-register', requireSession, requireStaff, requireAdministrator, async (req, res) => {
    try {
      const { users } = req.body;
      if (!Array.isArray(users) || users.length > 50) {
        return res.status(400).json({ message: 'Dữ liệu không hợp lệ. Phải là một mảng người dùng.' });
      }

      console.log(`Bulk registering ${users.length} users...`);
      const results = { success: 0, failed: 0 };

      for (const user of users) {
        const { username, password, role, area, organizationName } = user;
        
        if (typeof username !== 'string' || username.length > 128 || !username.trim() ||
            typeof password !== 'string' || password.length < 8 || Buffer.byteLength(password) > 72 || role !== 'citizen') {
          results.failed++;
          continue;
        }

        const hashedPassword = await bcrypt.hash(password, 10);

        // Try Supabase first
        if (supabase) {
          try {
            const { data: existingUser } = await supabase.from('users').select('username').eq('username', username).single();
            if (!existingUser) {
              const { error } = await supabase.from('users').insert([{
                username,
                password: hashedPassword,
                role,
                area,
                organizationName,
                status: 'active'
              }]);
              if (!error) {
                results.success++;
                continue;
              }
            } else {
              results.failed++; // Already exists
              continue;
            }
          } catch (err) {}
        }

        // Fallback to SQLite
        try {
          const existingUser = getDb().prepare('SELECT * FROM users WHERE username = ?').get(username);
          if (!existingUser) {
            const stmt = getDb().prepare(`
              INSERT INTO users (username, password, role, area, organizationName, status)
              VALUES (?, ?, ?, ?, ?, ?)
            `);
            stmt.run(username, hashedPassword, role, area, organizationName, 'active');
            results.success++;
          } else {
            results.failed++;
          }
        } catch (err) {
          results.failed++;
        }
      }

      res.json({ message: `Đã nhập thành công ${results.success} người dùng. Thất bại: ${results.failed}`, results });
    } catch (error) {
      console.error('Bulk registration error:', error);
      res.status(500).json({ message: 'Lỗi hệ thống khi nhập người dùng hàng loạt' });
    }
  });

  // Get Reports
  app.get('/api/reports', async (req, res) => {
    console.log(`[${new Date().toISOString()}] GET /api/reports - Request received`);
    try {
      // Try Supabase first if configured and not in backoff
      if (shouldTrySupabase()) {
        try {
          const { data, error } = await supabase
            .from('reports')
            .select('*')
            .order('timestamp', { ascending: false }).limit(50);
          
          if (!error && data) {
            const parsedReports = data.map((r: any) => ({
              ...r,
              isIssuePresent: !!r.isIssuePresent,
              aiAnalysis: {
                issueType: r.issueType,
                description: r.description,
                priority: r.priority,
                solution: r.solution,
                isIssuePresent: !!r.isIssuePresent
              }
            }));
            return res.json(fitReportPayload(parsedReports));
          }
          
          handleSupabaseError(error, req.method, req.url);
        } catch (err: any) {
          const errMsg = err.message || String(err);
          if (errMsg.includes('ENOTFOUND')) {
            console.warn(`Supabase Connection Error: DNS lookup failed. Backing off for 1 min.`);
            supabaseBackoffUntil = Date.now() + SUPABASE_BACKOFF_DURATION;
          } else {
            console.error('Supabase unexpected error:', errMsg);
          }
        }
      }

      const reports = getDb().prepare('SELECT * FROM reports ORDER BY timestamp DESC LIMIT 50').all();
      // Parse JSON fields if necessary or boolean conversion
      const parsedReports = reports.map((r: any) => ({
        ...r,
        isIssuePresent: !!r.isIssuePresent,
        aiAnalysis: {
          issueType: r.issueType,
          description: r.description,
          priority: r.priority,
          solution: r.solution,
          isIssuePresent: !!r.isIssuePresent
        }
      }));
      res.json(fitReportPayload(parsedReports));
    } catch (err) {
      console.error('Error fetching reports:', err);
      res.status(500).json({ message: 'Lỗi khi tải danh sách báo cáo' });
    }
  });

  // Create Report
  app.post('/api/reports', limitRequests(30), async (req, res) => {
    const report = req.body;
    if (!report || typeof report.id !== 'string' || report.id.length > 128 ||
        !Number.isFinite(report.latitude) || Math.abs(report.latitude) > 90 ||
        !Number.isFinite(report.longitude) || Math.abs(report.longitude) > 180 ||
        !report.aiAnalysis || typeof report.aiAnalysis.description !== 'string' ||
        report.aiAnalysis.description.length > 2000) {
      return res.status(400).json({ message: 'Báo cáo hoặc tọa độ không hợp lệ.' });
    }
    report.status = 'Báo cáo mới';
    
    // Determine area based on lat/lng using distance-based matching
    const districtCoords: Record<string, { lat: number, lng: number }> = {
      // Đà Nẵng
      'Hải Châu': { lat: 16.0474, lng: 108.2197 },
      'Thanh Khê': { lat: 16.0614, lng: 108.1801 },
      'Sơn Trà': { lat: 16.0911, lng: 108.2616 },
      'Ngũ Hành Sơn': { lat: 16.0025, lng: 108.2492 },
      'Liên Chiểu': { lat: 16.0592, lng: 108.1384 },
      'Cẩm Lệ': { lat: 15.9988, lng: 108.1916 },
      'Hòa Vang': { lat: 15.9867, lng: 108.0671 },
      // Quảng Nam
      'Tam Kỳ': { lat: 15.5647, lng: 108.4811 },
      'Hội An': { lat: 15.8801, lng: 108.3380 },
      'Điện Bàn': { lat: 15.8912, lng: 108.2415 },
      'Đại Lộc': { lat: 15.8854, lng: 108.0054 },
      'Duy Xuyên': { lat: 15.8197, lng: 108.2492 },
      'Thăng Bình': { lat: 15.7412, lng: 108.3715 },
      'Quế Sơn': { lat: 15.6812, lng: 108.1512 },
      'Núi Thành': { lat: 15.4212, lng: 108.6512 },
      'Phú Ninh': { lat: 15.5112, lng: 108.4512 },
      'Tiên Phước': { lat: 15.4812, lng: 108.3112 },
      'Bắc Trà My': { lat: 15.28, lng: 108.23 },
      'Nam Trà My': { lat: 15.05, lng: 108.08 },
      'Phước Sơn': { lat: 15.35, lng: 107.85 },
      'Hiệp Đức': { lat: 15.55, lng: 108.05 },
      'Nông Sơn': { lat: 15.65, lng: 107.95 },
      'Đông Giang': { lat: 15.95, lng: 107.85 },
      'Nam Giang': { lat: 15.65, lng: 107.65 },
      'Tây Giang': { lat: 15.9, lng: 107.45 }
    };

    const calculateDistance = (lat1: number, lon1: number, lat2: number, lon2: number) => {
      const R = 6371;
      const dLat = (lat2 - lat1) * Math.PI / 180;
      const dLon = (lon2 - lon1) * Math.PI / 180;
      const a = 
        Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * 
        Math.sin(dLon / 2) * Math.sin(dLon / 2);
      const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
      return R * c;
    };

    let area = 'Hải Châu';
    let minDistance = Infinity;

    Object.entries(districtCoords).forEach(([name, coords]) => {
      const dist = calculateDistance(report.latitude, report.longitude, coords.lat, coords.lng);
      if (dist < minDistance) {
        minDistance = dist;
        area = name;
      }
    });

    const timestamp = new Date().toISOString();

    // Try Supabase first
    if (supabase) {
      try {
        const { error } = await supabase
          .from('reports')
          .insert([{
            id: report.id,
            mediaUrl: report.mediaUrl,
            mediaType: report.mediaType,
            latitude: report.latitude,
            longitude: report.longitude,
            userDescription: report.userDescription,
            issueType: report.aiAnalysis.issueType,
            description: report.aiAnalysis.description,
            priority: report.aiAnalysis.priority,
            solution: report.aiAnalysis.solution,
            isIssuePresent: report.aiAnalysis.isIssuePresent ? 1 : 0,
            status: report.status,
            timestamp: timestamp,
            area: area
          }]);
        
        if (!error) {
          const fullReport = { ...report, area, timestamp };
          broadcast({ type: 'NEW_REPORT', report: fullReport });
          await createNotificationsForReport(fullReport);
          return res.status(201).json({ message: 'Báo cáo đã được lưu thành công (Supabase)' });
        }
        
        if (error.code === '23505') return res.status(200).json({ message: 'Báo cáo đã được ghi nhận.' });
      } catch (err: any) {
        if (!err.message?.includes('Could not find the table')) {
          console.error('Supabase error:', err.message || err);
        }
      }
    }

    if (supabase) return res.status(503).json({ message: 'Lưu trữ báo cáo tạm thời không khả dụng.' });

    const stmt = getDb().prepare(`
      INSERT INTO reports (id, mediaUrl, mediaType, latitude, longitude, userDescription, issueType, description, priority, solution, isIssuePresent, status, timestamp, area)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING
    `);

    try {
      const result = stmt.run(
        report.id,
        report.mediaUrl,
        report.mediaType,
        report.latitude,
        report.longitude,
        report.userDescription,
        report.aiAnalysis.issueType,
        report.aiAnalysis.description,
        report.aiAnalysis.priority,
        report.aiAnalysis.solution,
        report.aiAnalysis.isIssuePresent ? 1 : 0,
        report.status,
        timestamp,
        area
      );

      if (!result.changes) return res.status(200).json({ message: 'Báo cáo đã được ghi nhận.' });

      // Broadcast new report via WebSocket
      const fullReport = { ...report, area, timestamp };
      broadcast({ type: 'NEW_REPORT', report: fullReport });
      await createNotificationsForReport(fullReport);

      res.status(201).json({ message: 'Báo cáo đã được lưu thành công (SQLite)' });
    } catch (error) {
      console.error('Error saving report:', error);
      res.status(500).json({ message: 'Failed to save report' });
    }
  });

  // Bulk Create Reports
  app.post('/api/reports/bulk', requireSession, requireStaff, requireAdministrator, async (req, res) => {
    const { reports } = req.body;
    if (!Array.isArray(reports) || reports.length > 50) {
      return res.status(400).json({ message: 'Dữ liệu không hợp lệ. Phải là một mảng báo cáo.' });
    }

    console.log(`Bulk importing ${reports.length} reports...`);
    const timestamp = new Date().toISOString();
    const results = { success: 0, failed: 0 };

    // District coordinates for area matching
    const districtCoords: Record<string, { lat: number, lng: number }> = {
      'Hải Châu': { lat: 16.0474, lng: 108.2197 },
      'Thanh Khê': { lat: 16.0614, lng: 108.1801 },
      'Sơn Trà': { lat: 16.0911, lng: 108.2616 },
      'Ngũ Hành Sơn': { lat: 16.0025, lng: 108.2492 },
      'Liên Chiểu': { lat: 16.0592, lng: 108.1384 },
      'Cẩm Lệ': { lat: 15.9988, lng: 108.1916 },
      'Hòa Vang': { lat: 15.9867, lng: 108.0671 },
      'Tam Kỳ': { lat: 15.5647, lng: 108.4811 },
      'Hội An': { lat: 15.8801, lng: 108.3380 }
    };

    const calculateDistance = (lat1: number, lon1: number, lat2: number, lon2: number) => {
      const R = 6371;
      const dLat = (lat2 - lat1) * Math.PI / 180;
      const dLon = (lon2 - lon1) * Math.PI / 180;
      const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
      return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    };

    for (const report of reports) {
      let area = 'Hải Châu';
      let minDistance = Infinity;
      Object.entries(districtCoords).forEach(([name, coords]) => {
        const dist = calculateDistance(report.latitude, report.longitude, coords.lat, coords.lng);
        if (dist < minDistance) {
          minDistance = dist;
          area = name;
        }
      });

      const reportTimestamp = report.timestamp || timestamp;

      // Try Supabase
      if (supabase) {
        try {
          const { error } = await supabase.from('reports').insert([{
            id: report.id,
            mediaUrl: report.mediaUrl,
            mediaType: report.mediaType,
            latitude: report.latitude,
            longitude: report.longitude,
            userDescription: report.userDescription,
            issueType: report.aiAnalysis.issueType,
            description: report.aiAnalysis.description,
            priority: report.aiAnalysis.priority,
            solution: report.aiAnalysis.solution,
            isIssuePresent: report.aiAnalysis.isIssuePresent ? 1 : 0,
            status: report.status,
            timestamp: reportTimestamp,
            area: area
          }]);
          if (!error) {
            results.success++;
            await createNotificationsForReport({ ...report, area, timestamp: reportTimestamp });
            continue;
          }
          const isTableNotFound = error.code === '42P01' || error.message?.includes('Could not find the table');
          if (!isTableNotFound) {
             console.warn('Supabase bulk insert failed:', error.message);
          }
        } catch (err: any) {
          if (!err.message?.includes('Could not find the table')) {
            console.error('Supabase bulk insert error:', err);
          }
        }
      }

      // Fallback to SQLite
      try {
        const stmt = getDb().prepare(`
          INSERT INTO reports (id, mediaUrl, mediaType, latitude, longitude, userDescription, issueType, description, priority, solution, isIssuePresent, status, timestamp, area)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        stmt.run(
          report.id, report.mediaUrl, report.mediaType, report.latitude, report.longitude,
          report.userDescription, report.aiAnalysis.issueType, report.aiAnalysis.description,
          report.aiAnalysis.priority, report.aiAnalysis.solution, report.aiAnalysis.isIssuePresent ? 1 : 0,
          report.status, reportTimestamp, area
        );
        results.success++;
        await createNotificationsForReport({ ...report, area, timestamp: reportTimestamp });
      } catch (err) {
        console.error('SQLite bulk insert error:', err);
        results.failed++;
      }
    }

    broadcast({ type: 'NEW_REPORT' }); // Notify clients to refresh
    res.json({ message: `Đã nhập thành công ${results.success} báo cáo. Thất bại: ${results.failed}`, results });
  });

  // Update Report Status
  app.patch('/api/reports/:id/status', requireSession, requireStaff, async (req, res) => {
    const { id } = req.params;
    const { status } = req.body ?? {};
    if (!allowedStatuses.includes(status)) return res.status(400).json({ message: 'Trạng thái không hợp lệ.' });

    const staff = res.locals.staff as Session;
    const global = ['admin', 'environment_department'].includes(staff.role);
    if (!global && (staff.role === 'ward_manager' || !staff.area || staff.area === 'All')) return res.sendStatus(403);

    if (supabase) {
      let update = supabase.from('reports').update({ status }).eq('id', id);
      if (!global) update = update.eq('area', staff.area!);
      const { data, error } = await update.select('id').maybeSingle();
      if (error) return res.status(503).json({ message: 'Không thể lưu trạng thái lúc này.' });
      if (!data) return res.sendStatus(404);
    } else {
      const result = global
        ? getDb().prepare('UPDATE reports SET status = ? WHERE id = ?').run(status, id)
        : getDb().prepare('UPDATE reports SET status = ? WHERE id = ? AND area = ?').run(status, id, staff.area);
      if (!result.changes) return res.sendStatus(404);
    }

    broadcast({ type: 'REPORT_UPDATED', id, status });
    res.json({ message: 'Đã cập nhật trạng thái.' });
  });

  // External Model Analysis Proxy
  app.post('/api/external-analysis', requireSession, requireStaff, async (req, res) => {
    const { reportId, data } = req.body;
    const apiUrl = process.env.EXTERNAL_MODEL_API_URL;
    const apiKey = process.env.EXTERNAL_MODEL_API_KEY;

    if (!apiUrl) {
      return res.status(500).json({ message: 'Chưa cấu hình URL cho mô hình bên ngoài' });
    }

    try {
      console.log(`Sending report ${reportId} to external model for analysis...`);
      const response = await fetch(apiUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${apiKey}`
        },
        signal: AbortSignal.timeout(15_000),
        body: JSON.stringify({ reportId, image_data: data, timestamp: new Date().toISOString() })
      });

      if (!response.ok) throw new Error(`Mô hình ngoài trả về lỗi: ${response.status}`);
      const result = await response.json();
      res.json({ success: true, analysis: result });
    } catch (error: any) {
      console.error('External Model Error:', error);
      res.status(500).json({ message: 'Lỗi khi kết nối với mô hình bên ngoài' });
    }
  });

  // Get Notifications
  app.get('/api/notifications', requireSession, async (req, res) => {
    try {
      const decoded = res.locals.session as Session;

      // Try Supabase first
      if (supabase) {
        try {
          const { data, error } = await supabase
            .from('notifications')
            .select(`
              *,
              reports (area, issueType, priority)
            `)
            .eq('userId', decoded.id)
            .order('created_at', { ascending: false })
            .limit(50);
          
          if (!error && data) {
            const formatted = data.map((n: any) => ({
              ...n,
              area: n.reports?.area,
              issueType: n.reports?.issueType,
              priority: n.reports?.priority
            }));
            return res.json(formatted);
          }
        } catch (err) {}
      }

      const notifications = getDb().prepare(`
        SELECT n.*, r.area, r.issueType, r.priority 
        FROM notifications n
        LEFT JOIN reports r ON n.reportId = r.id
        WHERE n.userId = ?
        ORDER BY n.created_at DESC
        LIMIT 50
      `).all(decoded.id);
      
      res.json(notifications);
    } catch (error) {
      res.status(500).json({ message: 'Lỗi khi tải thông báo' });
    }
  });

  // Mark Notification as Read
  app.patch('/api/notifications/:id/read', requireSession, async (req, res) => {
    const { id } = req.params;
    const session = res.locals.session as Session;
    if (supabase) {
      const { data, error } = await supabase.from('notifications')
        .update({ isRead: 1 }).eq('id', id).eq('userId', session.id).select('id').maybeSingle();
      if (error) return res.status(503).json({ message: 'Không thể cập nhật thông báo.' });
      if (!data) return res.sendStatus(404);
    } else {
      const result = getDb().prepare('UPDATE notifications SET isRead = 1 WHERE id = ? AND userId = ?')
        .run(id, session.id);
      if (!result.changes) return res.sendStatus(404);
    }
    res.json({ success: true });
  });

  // Mark All Notifications as Read
  app.post('/api/notifications/read-all', requireSession, async (req, res) => {
    try {
      const decoded = res.locals.session as Session;

      // Try Supabase
      if (supabase) {
        const { error } = await supabase.from('notifications').update({ isRead: 1 }).eq('userId', decoded.id);
        if (error) return res.status(503).json({ message: 'Không thể cập nhật thông báo.' });
      } else {
        getDb().prepare('UPDATE notifications SET isRead = 1 WHERE userId = ?').run(decoded.id);
      }
      res.json({ success: true });
    } catch (error) {
      res.status(500).json({ message: 'Lỗi khi cập nhật thông báo' });
    }
  });

  // Get Stats for Dashboard
  app.get('/api/stats', async (req, res) => {
    try {
      // Try Supabase first
      if (supabase) {
        const { data: reports, error } = await supabase
          .from('reports')
          .select('priority, status, area, id, issueType, timestamp');
        
        if (!error && reports) {
          const total = reports.length;
          
          const byPriorityMap: Record<string, number> = {};
          const byStatusMap: Record<string, number> = {};
          const byAreaMap: Record<string, number> = {};
          
          reports.forEach(r => {
            byPriorityMap[r.priority] = (byPriorityMap[r.priority] || 0) + 1;
            byStatusMap[r.status] = (byStatusMap[r.status] || 0) + 1;
            byAreaMap[r.area] = (byAreaMap[r.area] || 0) + 1;
          });

          const byPriority = Object.entries(byPriorityMap).map(([priority, count]) => ({ priority, count }));
          const byStatus = Object.entries(byStatusMap).map(([status, count]) => ({ status, count }));
          const byArea = Object.entries(byAreaMap).map(([area, count]) => ({ area, count }));
          const recentActivity = [...reports]
            .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
            .slice(0, 5)
            .map(r => ({ id: r.id, issueType: r.issueType, timestamp: r.timestamp, status: r.status }));

          return res.json({
            total,
            byPriority,
            byStatus,
            byArea,
            recentActivity
          });
        }
        
        const isTableNotFound = error?.code === '42P01' || (error?.message && error.message.includes('Could not find the table'));
        if (!isTableNotFound) {
          console.warn('Supabase stats failed:', error.message || error);
        }
      }

      const totalReports = getDb().prepare('SELECT count(*) as count FROM reports').get() as any;
      const byPriority = getDb().prepare('SELECT priority, count(*) as count FROM reports GROUP BY priority').all();
      const byStatus = getDb().prepare('SELECT status, count(*) as count FROM reports GROUP BY status').all();
      const byArea = getDb().prepare('SELECT area, count(*) as count FROM reports GROUP BY area').all();
      const recentActivity = getDb().prepare('SELECT id, issueType, timestamp, status FROM reports ORDER BY timestamp DESC LIMIT 5').all();

      res.json({
        total: totalReports.count,
        byPriority,
        byStatus,
        byArea,
        recentActivity
      });
    } catch (err) {
      console.error('Stats error:', err);
      res.status(500).json({ message: 'Lỗi khi tải thống kê' });
    }
  });

  // --- Order Management ---
  app.post('/api/orders', requireSession, async (req, res) => {
    try {
      const decoded = res.locals.session as Session;

      const { productName, quantity, address, phone } = req.body;

      if (supabase) {
        const { data, error } = await supabase
          .from('orders')
          .insert([{
            userId: decoded.id,
            productName,
            quantity,
            address,
            phone,
            status: 'pending'
          }])
          .select()
          .single();
        
        if (!error) {
          return res.status(201).json(data);
        }
        console.error('Supabase order error:', error);
      }

      // Fallback or if Supabase not configured - use SQLite
      try {
        const stmt = getDb().prepare(`
          INSERT INTO orders (userId, productName, quantity, address, phone, status)
          VALUES (?, ?, ?, ?, ?, 'pending')
        `);
        const result = stmt.run(decoded.id, productName, quantity, address, phone);
        return res.status(201).json({ id: result.lastInsertRowid, userId: decoded.id, productName, quantity, address, phone, status: 'pending' });
      } catch (sqliteErr) {
        console.error('SQLite order error:', sqliteErr);
        res.status(500).json({ message: 'Lỗi khi tạo đơn hàng' });
      }
    } catch (error) {
      console.error('Order creation error:', error);
      res.status(500).json({ message: 'Lỗi hệ thống khi tạo đơn hàng' });
    }
  });

  app.get('/api/orders', requireSession, async (req, res) => {
    try {
      const decoded = res.locals.session as Session;

      if (supabase) {
        const { data, error } = await supabase
          .from('orders')
          .select('*')
          .eq('userId', decoded.id)
          .order('created_at', { ascending: false });
        
        if (!error) {
          return res.json(data);
        }
      }

      // SQLite fallback
      const orders = getDb().prepare('SELECT * FROM orders WHERE userId = ? ORDER BY created_at DESC').all(decoded.id);
      res.json(orders);
    } catch (error) {
      res.status(500).json({ message: 'Lỗi khi tải đơn hàng' });
    }
  });

  // 404 handler for API routes
  app.use('/api', (req, res) => {
    res.status(404).json({ message: 'Không tìm thấy API.' });
  });

  const handleApiError: express.ErrorRequestHandler = (error, _req, res, next) => {
    if (res.headersSent) return next(error);
    const status = error.status === 400 || error.status === 413 ? error.status : 503;
    res.status(status).json({ message: status === 413 ? 'Dữ liệu quá lớn.' : 'Không thể xử lý yêu cầu.' });
  };
  app.use('/api', handleApiError);

  // Vite middleware for development
  if (!isVercel && process.env.NODE_ENV === 'development') {
    try {
      console.log('[VITE] Starting Vite dev middleware...');
      const { createServer: createViteServer } = await import('vite');
      const vite = await createViteServer({
        server: { middlewareMode: true },
        appType: 'spa',
      });
      app.use(vite.middlewares);
      console.log('[VITE] Vite dev middleware started.');
    } catch (viteError) {
      console.error('[VITE] Failed to start Vite middleware:', viteError);
    }
  } else if (!isVercel && process.env.NODE_ENV === 'production') {
    // Serve static files in production from dist/
    const distPath = path.resolve(process.cwd(), 'dist');
    console.log(`[SERVER] Production mode: serving static files from ${distPath}`);
    app.use(express.static(distPath));
    
    // SPA fallback for production - all non-API routes serve index.html
    app.get('/{*all}', (req, res) => {
      if (path.extname(req.path)) return res.sendStatus(404);
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  if (!isVercel && process.env.NODE_ENV !== 'test') server.listen(PORT, '0.0.0.0');

  return app;
}

export const appPromise = startServer();
export default async (req: any, res: any) => {
  const app = await appPromise;
  return app(req, res);
};
