import { startDevice, rotate } from '../services/session';
import { Failure } from '../repositories/db';
import { outcome, type Context } from './context';
import jwt from 'jsonwebtoken';
import { uuidv4 } from '../utils/uuid';
import { eq } from 'drizzle-orm';
import config from '../config';
import { getDatabase, schema, intervalDays } from '../db/index';
import { hashPassword, verifyPassword } from '../utils/hash';
import { isString } from '../utils/env';

// ===== 辅助函数 =====

function generateAccessToken(payload: { id: string; username: string; role: string; deviceId?: string }): string {
    return jwt.sign(payload, config.jwtSecret, { expiresIn: config.jwtExpiresIn });
}

async function generateRefreshToken(userId: string): Promise<string> {
    const db = getDatabase();
    const id = uuidv4();
    const token = `${uuidv4()}-${uuidv4()}`;

    await db
        .insert(schema.refreshTokens)
        .values({
            id,
            userId,
            token,
            expiresAt: intervalDays(30)
        })
        .execute();

    return token;
}

// ===== 控制器 =====

/**
 * 用户注册
 */
export async function register(req: Context) {
    try {
        // 自助注册开关（默认关闭，避免开放注册被滥用）
        if (!config.allowRegistration) {
            return outcome(403, { error: 'auth.registrationDisabled' });
        }

        const { username, password } = req.body;

        if (!isString(username) || !isString(password)) {
            return outcome(400, { error: 'auth.emptyCredentials' });
        }

        if (username.length < 3 || username.length > 32) {
            return outcome(400, { error: 'auth.usernameLength' });
        }

        // 密码策略：最小长度（默认 8）+ 必须同时包含字母和数字
        if (password.length < config.minPasswordLength) {
            return outcome(400, { error: 'auth.passwordLength' });
        }
        if (!/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) {
            return outcome(400, { error: 'auth.passwordStrength' });
        }

        const db = getDatabase();

        // 检查用户名是否已存在
        const existing = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.username, username)).limit(1).execute();

        if (existing.length > 0) {
            return outcome(409, { error: 'auth.usernameExists' });
        }

        const id = uuidv4();
        const hash = hashPassword(password);

        await db.insert(schema.users).values({ id, username, passwordHash: hash, role: 'user' }).execute();

        const token = generateAccessToken({ id, username, role: 'user' });
        const refreshToken = await generateRefreshToken(id);

        return outcome(201, {
            message: 'auth.registerSuccess',
            user: { id, username, role: 'user' },
            token,
            refreshToken
        });
    } catch (err) {
        console.error('[Auth] 注册失败:', err);
        return outcome(500, { error: 'error.internal' });
    }
}

/**
 * 用户登录
 */
export async function login(req: Context) {
    try {
        const { username, password } = req.body;

        if (!isString(username) || !isString(password)) {
            return outcome(400, { error: 'auth.emptyCredentials' });
        }

        const db = getDatabase();
        const users = await db
            .select({
                id: schema.users.id,
                username: schema.users.username,
                role: schema.users.role,
                banned: schema.users.banned,
                passwordHash: schema.users.passwordHash
            })
            .from(schema.users)
            .where(eq(schema.users.username, username))
            .limit(1)
            .execute();

        const user = users[0];
        if (!user) {
            return outcome(401, { error: 'auth.invalidCredentials' });
        }

        const valid = verifyPassword(password, user.passwordHash);
        if (!valid) {
            return outcome(401, { error: 'auth.invalidCredentials' });
        }

        // 检查是否被封禁
        if (user.banned) {
            return outcome(403, { error: 'auth.banned' });
        }

        const name = req.body.deviceName;
        const device = typeof name === 'string' && name.trim() ? await startDevice(user.id, name.trim().slice(0, 100)) : null;
        const token = generateAccessToken({ id: user.id, username: user.username, role: user.role, deviceId: device?.deviceId });
        const refreshToken = device?.refreshToken ?? (await generateRefreshToken(user.id));

        return outcome(200, {
            message: 'auth.loginSuccess',
            user: { id: user.id, username: user.username, role: user.role },
            token,
            refreshToken
        });
    } catch (err) {
        console.error('[Auth] 登录失败:', err);
        return outcome(500, { error: 'error.internal' });
    }
}

/**
 * 刷新令牌
 */
export async function refreshToken(req: Context) {
    try {
        const { refreshToken: token } = req.body;

        if (!isString(token)) {
            return outcome(400, { error: 'auth.refreshTokenEmpty' });
        }

        const rotated = await rotate(token);
        return outcome(200, { token: generateAccessToken(rotated.payload), refreshToken: rotated.refreshToken });
    } catch (err) {
        if (err instanceof Failure) {
            return outcome(err.status, { error: err.message });
        }
        console.error('[Auth] 刷新令牌失败:', err);
        return outcome(500, { error: 'error.internal' });
    }
}

/**
 * 用户登出：撤销该用户的所有 refresh token（服务端会话失效）
 */
export async function logout(req: Context) {
    try {
        const db = getDatabase();
        // 撤销该用户全部 refresh token；登出后旧的 refresh token 无法再刷新会话
        if (req.user!.id) {
            await db.delete(schema.refreshTokens).where(eq(schema.refreshTokens.userId, req.user!.id)).execute();
        }
        return outcome(200, { message: 'auth.logoutSuccess' });
    } catch (err) {
        console.error('[Auth] 登出失败:', err);
        return outcome(500, { error: 'error.internal' });
    }
}

/**
 * 获取当前用户信息
 */
export async function getProfile(req: Context) {
    try {
        const db = getDatabase();
        const users = await db
            .select({
                id: schema.users.id,
                username: schema.users.username,
                role: schema.users.role,
                createdAt: schema.users.createdAt
            })
            .from(schema.users)
            .where(eq(schema.users.id, req.user!.id!))
            .limit(1)
            .execute();

        const user = users[0];
        if (!user) {
            return outcome(404, { error: 'auth.userNotFound' });
        }

        return outcome(200, { user });
    } catch (err) {
        console.error('[Auth] 获取用户信息失败:', err);
        return outcome(500, { error: 'error.internal' });
    }
}

/**
 * 修改密码：验证旧密码 + 新密码策略，更新后撤销该用户全部 refresh token（旧会话/其他设备失效）
 * POST /api/auth/change-password
 * Body: { oldPassword, newPassword }
 */
export async function changePassword(req: Context) {
    try {
        const { oldPassword, newPassword } = req.body;
        if (!isString(oldPassword) || !isString(newPassword)) {
            return outcome(400, { error: 'auth.emptyCredentials' });
        }
        if (newPassword.length < config.minPasswordLength) {
            return outcome(400, { error: 'auth.passwordLength' });
        }
        if (!/[A-Za-z]/.test(newPassword) || !/[0-9]/.test(newPassword)) {
            return outcome(400, { error: 'auth.passwordStrength' });
        }

        const db = getDatabase();
        const users = await db.select({ id: schema.users.id, passwordHash: schema.users.passwordHash }).from(schema.users).where(eq(schema.users.id, req.user!.id!)).limit(1).execute();
        const user = users[0];
        if (!user) {
            return outcome(404, { error: 'auth.userNotFound' });
        }
        if (!verifyPassword(oldPassword, user.passwordHash)) {
            return outcome(400, { error: 'auth.invalidCredentials' });
        }
        // 新密码不能与旧密码相同
        if (verifyPassword(newPassword, user.passwordHash)) {
            return outcome(400, { error: 'auth.samePassword' });
        }

        await db
            .update(schema.users)
            .set({ passwordHash: hashPassword(newPassword), updatedAt: new Date().toISOString() })
            .where(eq(schema.users.id, user.id))
            .execute();
        // 修改密码后撤销全部 refresh token，使旧会话/其他设备失效
        await db.delete(schema.refreshTokens).where(eq(schema.refreshTokens.userId, user.id)).execute();

        return outcome(200, { message: 'auth.passwordChanged' });
    } catch (err) {
        console.error('[Auth] 修改密码失败:', err);
        return outcome(500, { error: 'error.internal' });
    }
}
