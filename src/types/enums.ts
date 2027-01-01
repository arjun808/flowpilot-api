// Auth & User
export enum UserRole {
  USER = 'user',
  ADMIN = 'admin',
}

// Subscription & Plans
export enum PlanType {
  FREE = 'free',
  PRO = 'pro',
  BUSINESS = 'business',
}

export enum SubscriptionStatus {
  ACTIVE = 'active',
  EXPIRED = 'expired',
  CANCELLED = 'cancelled',
  FREE = 'free'
}

// Database & Health
export enum DatabaseStatus {
  DISCONNECTED = 'disconnected',
  CONNECTED = 'connected',
  CONNECTING = 'connecting',
  DISCONNECTING = 'disconnecting',
}

export enum HealthState {
  OK = 'ok',
  DEGRADED = 'degraded',
}

// Runtime & Logging
export enum NodeEnv {
  DEVELOPMENT = 'development',
  TEST = 'test',
  PRODUCTION = 'production',
}

export enum LogLevel {
  FATAL = 'fatal',
  ERROR = 'error',
  WARN = 'warn',
  INFO = 'info',
  DEBUG = 'debug',
  TRACE = 'trace',
  SILENT = 'silent',
}
