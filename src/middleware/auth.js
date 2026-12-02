import jwt from 'jsonwebtoken';
import { Admin } from '../models/Admin.js';
import { env } from '../config/env.js';

function extractToken(req) {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  if (req.cookies && req.cookies.sh_token) {
    return req.cookies.sh_token;
  }
  return null;
}

export async function requireAdmin(req, res, next) {
  try {
    const token = extractToken(req);
    if (!token) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    const payload = jwt.verify(token, env.jwtSecret);
    const admin = await Admin.findById(payload.sub).lean();
    if (!admin) {
      return res.status(401).json({ error: 'Invalid or expired session' });
    }

    req.admin = admin;
    return next();
  } catch (err) {
    return res.status(401).json({ error: 'Invalid or expired authentication token' });
  }
}

export async function optionalAdmin(req, res, next) {
  try {
    const token = extractToken(req);
    if (!token) {
      req.admin = null;
      return next();
    }
    const payload = jwt.verify(token, env.jwtSecret);
    const admin = await Admin.findById(payload.sub).lean();
    req.admin = admin || null;
  } catch {
    req.admin = null;
  }
  return next();
}
