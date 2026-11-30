import { JwtStrategy } from './jwt.strategy';
import { ConfigService } from '@nestjs/config';
import { UsersService } from '../../users/users.service';
import type { AuthUser } from '../../../common/decorators/current-user.decorator';
import { Test } from '@nestjs/testing';
import { UnauthorizedException } from '@nestjs/common';
import { AppConfigService } from '../../../config/env.config';
import { AppHttpException } from '../../../common/errors/app-http.exception';
import { ErrorCode } from '../../../common/errors/error-codes';

describe('JwtStrategy', () => {
  let strategy: JwtStrategy;
  let usersService: jest.Mocked<Pick<UsersService, 'findById'>>;
  /** Permite alternar el flag `EMAIL_VERIFICATION_REQUIRED` entre pruebas. */
  let verificationRequired: boolean;

  beforeEach(async () => {
    verificationRequired = false;
    const usersServiceMock = {
      findById: jest.fn(),
    };
    const configMock = {
      get: jest.fn((key: string) => {
        if (key === 'JWT_SECRET') return 'a'.repeat(64);
        if (key === 'JWT_ACCESS_TTL') return '5m';
        return undefined;
      }),
    } as unknown as ConfigService;

    const appConfigMock = {
      get mail() {
        return { verificationRequired };
      },
    } as unknown as AppConfigService;

    const moduleRef = await Test.createTestingModule({
      providers: [
        JwtStrategy,
        { provide: UsersService, useValue: usersServiceMock },
        { provide: ConfigService, useValue: configMock },
        { provide: AppConfigService, useValue: appConfigMock },
      ],
    }).compile();

    strategy = moduleRef.get(JwtStrategy);
    usersService = moduleRef.get(UsersService);
  });

  it('returns the user when the JWT payload references a real user', async () => {
    const userRow = { id: 42, email: 'a@b.c', fullName: 'A B', role: 'student' };
    usersService.findById.mockResolvedValue(userRow as never);
    const payload = { sub: 42, email: 'a@b.c', type: 'access' as const };
    const result = await strategy.validate(payload);
    expect(result).toEqual<AuthUser>({ id: 42, email: 'a@b.c', fullName: 'A B', role: 'student' });
  });

  it('preserves admin role from UsersService in the validated AuthUser', async () => {
    const userRow = { id: 1, email: 'admin@b.c', fullName: 'Admin', role: 'admin' };
    usersService.findById.mockResolvedValue(userRow as never);
    const payload = { sub: 1, email: 'admin@b.c', type: 'access' as const };
    const result = await strategy.validate(payload);
    expect(result).toEqual<AuthUser>({
      id: 1,
      email: 'admin@b.c',
      fullName: 'Admin',
      role: 'admin',
    });
  });

  it('rejects a refresh token used as a bearer access token', async () => {
    const payload = { sub: 42, email: 'a@b.c', type: 'refresh' as const };
    await expect(strategy.validate(payload)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(usersService.findById).not.toHaveBeenCalled();
  });

  it('throws UnauthorizedException when the user no longer exists', async () => {
    usersService.findById.mockResolvedValue(null);
    const payload = { sub: 999, email: 'gone@x.com', type: 'access' as const };
    await expect(strategy.validate(payload)).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('rejects an unverified account when the email verification is required', async () => {
    verificationRequired = true;
    usersService.findById.mockResolvedValue({
      id: 42,
      email: 'a@b.c',
      fullName: 'A B',
      emailVerifiedAt: null,
    } as never);
    const payload = { sub: 42, email: 'a@b.c', type: 'access' as const };

    const error = await strategy.validate(payload).then(
      () => null,
      (caught: unknown) => caught as AppHttpException,
    );

    expect(error).toBeInstanceOf(AppHttpException);
    expect(error?.getResponse()).toMatchObject({ code: ErrorCode.AUTH_EMAIL_NOT_VERIFIED });
  });

  it('accepts a verified account when the email verification is required', async () => {
    verificationRequired = true;
    usersService.findById.mockResolvedValue({
      id: 42,
      email: 'a@b.c',
      fullName: 'A B',
      emailVerifiedAt: new Date(),
    } as never);
    const payload = { sub: 42, email: 'a@b.c', type: 'access' as const };

    const result = await strategy.validate(payload);

    expect(result).toEqual<AuthUser>({ id: 42, email: 'a@b.c', fullName: 'A B', role: 'student' });
  });

  it('accepts an unverified account when the email verification is not required', async () => {
    verificationRequired = false;
    usersService.findById.mockResolvedValue({
      id: 42,
      email: 'a@b.c',
      fullName: 'A B',
      emailVerifiedAt: null,
    } as never);
    const payload = { sub: 42, email: 'a@b.c', type: 'access' as const };

    const result = await strategy.validate(payload);

    expect(result).toEqual<AuthUser>({ id: 42, email: 'a@b.c', fullName: 'A B', role: 'student' });
  });

  it('rejects tokens whose tokenVersion lags behind the user record', async () => {
    usersService.findById.mockResolvedValue({
      id: 42,
      email: 'a@b.c',
      fullName: 'A B',
      role: 'student',
      tokenVersion: 3,
      deletedAt: null,
    } as never);

    await expect(
      strategy.validate({ sub: 42, email: 'a@b.c', type: 'access', tv: 2 }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('validates active session id (sid) and rejects revoked sessions when db is present', async () => {
    const limit = jest.fn();
    const dbMock = {
      select: jest.fn().mockReturnValue({
        from: jest.fn().mockReturnValue({
          where: jest.fn().mockReturnValue({ limit }),
        }),
      }),
    };
    const strategyWithDb = new JwtStrategy(
      { get: jest.fn().mockReturnValue('a'.repeat(64)) } as unknown as ConfigService,
      usersService as unknown as UsersService,
      {
        get mail() {
          return { verificationRequired: false };
        },
      } as unknown as AppConfigService,
      undefined,
      dbMock as never,
    );

    usersService.findById.mockResolvedValue({
      id: 42,
      email: 'a@b.c',
      fullName: 'A B',
      role: 'student',
      tokenVersion: 1,
      deletedAt: null,
    } as never);

    limit.mockResolvedValueOnce([
      {
        id: 19,
        abilities: '["refresh"]',
        expiresAt: new Date(Date.now() + 60_000),
      },
    ]);
    const valid = await strategyWithDb.validate({
      sub: 42,
      email: 'a@b.c',
      type: 'access',
      sid: 19,
      tv: 1,
    });
    expect(valid.sessionId).toBe(19);

    limit.mockResolvedValueOnce([
      {
        id: 19,
        abilities: '["revoked"]',
        expiresAt: new Date(Date.now() + 60_000),
      },
    ]);
    await expect(
      strategyWithDb.validate({ sub: 42, email: 'a@b.c', type: 'access', sid: 19, tv: 1 }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });
});
