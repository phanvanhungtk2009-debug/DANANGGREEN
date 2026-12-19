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
import { attachmentLimit, attachmentTypes } from './reportAttachments.js';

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

const reportColumns = 'id,mediaType,latitude,longitude,userDescription,issueType,description,priority,solution,isIssuePresent,status,timestamp,area';

function formatReport(row: any) {
  const isIssuePresent = Boolean(row.isIssuePresent);
  return {
    ...row,
    mediaUrl: row.mediaUrl ?? '',
    isIssuePresent,
    aiAnalysis: {
      issueType: row.issueType, description: row.description, priority: row.priority,
      solution: row.solution, isIssuePresent,
    },
  };
}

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

function resolveArea(latitude: number, longitude: number) {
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
    const dist = calculateDistance(latitude, longitude, coords.lat, coords.lng);
    if (dist < minDistance) {
      minDistance = dist;
      area = name;
    }
  });
  return area;
}

const issueTypes = [
  'Xả rác không đúng nơi quy định', 'Ngập lụt', 'Sạt lở đất',
  'Cần chăm sóc cây xanh', 'Khác', 'Không có sự cố', 'Đang chờ phân tích',
];
const priorities = ['Cao', 'Trung bình', 'Thấp'];

function parseReport(report: any, imported = false) {
  const analysis = report?.aiAnalysis;
  if (typeof report?.id !== 'string' || !report.id.trim() || report.id.length > 128 ||
      !Number.isFinite(report.latitude) || Math.abs(report.latitude) > 90 ||
      !Number.isFinite(report.longitude) || Math.abs(report.longitude) > 180 ||
      typeof analysis?.description !== 'string' || !analysis.description.trim() ||
      analysis.description.length > 2000 || !issueTypes.includes(analysis.issueType) ||
      !priorities.includes(analysis.priority) || typeof analysis.solution !== 'string' ||
      analysis.solution.length > 2000 || typeof analysis.isIssuePresent !== 'boolean' ||
      (report.userDescription != null &&
        (typeof report.userDescription !== 'string' || report.userDescription.length > 2000))) return null;

  const mediaUrl = report.mediaUrl ?? '';
  const mediaType = report.mediaType ?? 'image';
  if (typeof mediaUrl !== 'string' || !['image', 'video'].includes(mediaType)) return null;
  if (mediaUrl && !(imported && mediaUrl.length <= 2048 && /^https:\/\//i.test(mediaUrl))) {
    const comma = mediaUrl.indexOf(',');
    const mime = mediaUrl.slice(5, comma - ';base64'.length);
    const encoded = mediaUrl.slice(comma + 1);
    if (!attachmentTypes.some(type => type === mime) || !mime.startsWith(mediaType + '/') ||
        !mediaUrl.startsWith(`data:${mime};base64,`) ||
        !encoded || encoded.length % 4 !== 0 || encoded.length > 4 * Math.ceil(attachmentLimit / 3) ||
        !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded) ||
        Buffer.from(encoded, 'base64').byteLength > attachmentLimit) return null;
  }

  const timestamp = imported && report.timestamp ? new Date(report.timestamp) : new Date();
  const status = imported && report.status ? report.status : allowedStatuses[0];
  if (!Number.isFinite(timestamp.getTime()) || !allowedStatuses.includes(status)) return null;

  return {
    id: report.id, mediaUrl, mediaType, latitude: report.latitude, longitude: report.longitude,
    userDescription: report.userDescription ?? '', issueType: analysis.issueType,
    description: analysis.description, priority: analysis.priority, solution: analysis.solution,
    isIssuePresent: analysis.isIssuePresent ? 1 : 0, status, timestamp: timestamp.toISOString(),
    area: resolveArea(report.latitude, report.longitude),
  };
}

async function persistReport(report: NonNullable<ReturnType<typeof parseReport>>) {
  if (supabase) {
    const { data, error } = await supabase.rpc('create_report_with_notifications', { report });
    if (error || typeof data !== 'boolean') {
      console.warn('Report RPC failed:', error?.code ?? 'unexpected response');
      throw new Error('Không thể lưu báo cáo.');
    }
    return data;
  }
  const db = getDb();
  return db.transaction(() => {
    const result = db.prepare(`
      INSERT INTO reports (${reportColumns},mediaUrl)
      VALUES (@id,@mediaType,@latitude,@longitude,@userDescription,@issueType,@description,@priority,
        @solution,@isIssuePresent,@status,@timestamp,@area,@mediaUrl)
      ON CONFLICT(id) DO NOTHING
    `).run(report);
    if (!result.changes) return false;
    const message = `Báo cáo mới: ${report.issueType} tại ${report.area}. Mức độ ưu tiên: ${report.priority}.`;
    db.prepare(`
      INSERT INTO notifications (userId, reportId, message, type)
      SELECT id, @reportId, @message, 'new_report' FROM users
      WHERE status = 'active' AND (role IN ('admin', 'environment_department') OR
        (role IN ('district_manager', 'department_manager') AND area = @area))
    `).run({ reportId: report.id, area: report.area, message });
    return true;
  })();
}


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

    const authReady = Boolean(JWT_SECRET && JWT_SECRET.length >= 32);
    const ready = (!supabase && !isVercel) || (authReady && status.supabase === 'connected');
    res.status(ready ? 200 : 503).json({ ...status, ready });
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

  // The app uses lightweight map summaries. Keep the legacy list response for existing callers.
  app.get('/api/reports', async (req, res) => {
    const summary = req.query.summary === '1';
    const columns = summary ? reportColumns : '*';
    if (supabase) {
      if (shouldTrySupabase()) {
        const { data, error } = await supabase.from('reports').select(columns)
          .order('timestamp', { ascending: false }).order('id').limit(50);
        if (!error) return res.json(fitReportPayload((data ?? []).map(formatReport)));
        handleSupabaseError(error, req.method, req.path);
      }
      return res.status(503).json({ message: 'Danh sách báo cáo tạm thời không khả dụng.' });
    }

    const records = getDb().prepare(`
      SELECT ${columns} FROM reports ORDER BY timestamp DESC, id ASC LIMIT 50
    `).all();
    res.json(fitReportPayload(records.map(formatReport)));
  });

  app.get('/api/reports/:id', async (req, res) => {
    const { id } = req.params;
    if (id.length > 128) return res.status(400).json({ message: 'Mã báo cáo không hợp lệ.' });
    let record;
    if (supabase) {
      const { data, error } = await supabase.from('reports').select('*').eq('id', id).maybeSingle();
      if (error) return res.status(503).json({ message: 'Chi tiết báo cáo tạm thời không khả dụng.' });
      record = data;
    } else {
      record = getDb().prepare('SELECT * FROM reports WHERE id = ?').get(id);
    }
    if (!record) return res.status(404).json({ message: 'Không tìm thấy báo cáo.' });
    const report = formatReport(record);
    // Keep the full response inside Vercel's default payload limit, including legacy rows.
    if (Buffer.byteLength(JSON.stringify(report)) > 4_000_000) {
      report.mediaUrl = '';
      report.mediaUnavailable = true;
    }
    res.json(report);
  });

  app.post('/api/reports', limitRequests(30), async (req, res) => {
    const report = parseReport(req.body);
    if (!report) return res.status(400).json({ message: 'Báo cáo, tọa độ hoặc tệp đính kèm không hợp lệ.' });

    try {
      if (!await persistReport(report)) return res.status(200).json({ message: 'Báo cáo đã được ghi nhận.' });
      broadcast({ type: 'NEW_REPORT', report: formatReport(report) });
      return res.status(201).json({ message: 'Báo cáo đã được lưu.' });
    } catch (error) {
      console.error('Error saving report:', error);
      return res.status(503).json({ message: 'Lưu trữ báo cáo tạm thời không khả dụng.' });
    }
  });

  app.post('/api/reports/bulk', requireSession, requireStaff, requireAdministrator, async (req, res) => {
    const { reports } = req.body ?? {};
    if (!Array.isArray(reports) || reports.length > 50) {
      return res.status(400).json({ message: 'Dữ liệu không hợp lệ. Phải là một mảng báo cáo.' });
    }

    const results = { success: 0, failed: 0 };
    for (const input of reports) {
      const report = parseReport(input, true);
      if (!report) {
        results.failed++;
        continue;
      }
      try {
        await persistReport(report);
        results.success++;
      } catch {
        results.failed++;
      }
    }
    if (results.success) broadcast({ type: 'NEW_REPORT' });
    res.json({ message: `Đã ghi nhận ${results.success} báo cáo. Thất bại: ${results.failed}`, results });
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
  app.get('/api/notifications', requireSession, async (_req, res) => {
    const session = res.locals.session as Session;
    if (supabase) {
      const { data, error } = await supabase.from('notifications')
        .select('*, reports (area, issueType, priority)')
        .eq('userId', session.id).order('created_at', { ascending: false }).order('id', { ascending: false }).limit(50);
      if (error) return res.status(503).json({ message: 'Không thể tải thông báo lúc này.' });
      return res.json((data ?? []).map(({ reports, ...notification }) => ({
        ...notification,
        area: reports?.area, issueType: reports?.issueType, priority: reports?.priority,
      })));
    }

    const notifications = getDb().prepare(`
      SELECT n.*, r.area, r.issueType, r.priority
      FROM notifications n LEFT JOIN reports r ON n.reportId = r.id
      WHERE n.userId = ? ORDER BY n.created_at DESC, n.id DESC LIMIT 50
    `).all(session.id);
    res.json(notifications);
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
        
        handleSupabaseError(error, req.method, req.path);
        return res.status(503).json({ message: 'Thống kê tạm thời không khả dụng.' });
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
