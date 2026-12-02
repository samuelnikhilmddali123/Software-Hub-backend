import express from 'express';
import jwt from 'jsonwebtoken';
import { Admin } from '../models/Admin.js';
import { env } from '../config/env.js';
import { requireAdmin } from '../middleware/auth.js';

const router = express.Router();

function issueToken(admin) {
  return jwt.sign(
    {
      sub: String(admin._id),
      email: admin.email,
      name: admin.name,
    },
    env.jwtSecret,
    { expiresIn: env.jwtExpiresIn }
  );
}

function setAuthCookie(res, token) {
  const isProd = env.nodeEnv === 'production';
  res.cookie('sh_token', token, {
    httpOnly: true,
    sameSite: isProd ? 'none' : 'lax',
    secure: isProd,
    maxAge: 7 * 24 * 60 * 60 * 1000,
    path: '/',
  });
}

router.post('/login', async (req, res, next) => {
  try {
    const email = String(req.body.email || '').toLowerCase().trim();
    const password = String(req.body.password || '');

    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required.' });
    }

    const admin = await Admin.findOne({ email }).select('+passwordHash');
    if (!admin) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    const valid = await admin.verifyPassword(password);
    if (!valid) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    admin.lastLoginAt = new Date();
    await admin.save();

    const token = issueToken(admin);
    setAuthCookie(res, token);

    return res.json({
      token,
      admin: {
        id: admin._id,
        email: admin.email,
        name: admin.name,
        lastLoginAt: admin.lastLoginAt,
      },
    });
  } catch (err) {
    return next(err);
  }
});

router.post('/logout', (_req, res) => {
  res.clearCookie('sh_token', { path: '/' });
  return res.json({ ok: true });
});

router.get('/me', requireAdmin, (req, res) => {
  return res.json({
    admin: {
      id: req.admin._id,
      email: req.admin.email,
      name: req.admin.name,
      lastLoginAt: req.admin.lastLoginAt,
    },
  });
});

router.put('/password', requireAdmin, async (req, res, next) => {
  try {
    const { currentPassword, newPassword } = req.body;
    if (!currentPassword || !newPassword || String(newPassword).length < 8) {
      return res.status(400).json({
        error: 'Current password and a new password (at least 8 characters) are required.',
      });
    }

    const admin = await Admin.findById(req.admin._id).select('+passwordHash');
    const valid = await admin.verifyPassword(String(currentPassword));
    if (!valid) {
      return res.status(401).json({ error: 'Current password is incorrect.' });
    }

    admin.passwordHash = await Admin.hashPassword(String(newPassword));
    await admin.save();

    return res.json({ ok: true, message: 'Password updated successfully.' });
  } catch (err) {
    return next(err);
  }
});

export default router;
