import type { ClientConfig } from "pg";
export function managedPgConfig(databaseUrl: string): ClientConfig & { host: string; database: string; user: string; port: number };
export function safePgCode(error: unknown): string;
export function localPgConfig(databaseUrl: string): ClientConfig & { host: string; database: string; user: string; port: number };
export function privateNetworkPgConfig(databaseUrl: string): ClientConfig & { host: string; database: string; user: string; port: number };
export function runtimePgConfig(databaseUrl: string, env?: Record<string, string | undefined>): ClientConfig & { host: string; database: string; user: string; port: number };
export function databasePoolMax(value?: string): number;
