import { createHash } from "node:crypto";
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { createRequire } from "node:module";
import { Server, Socket } from "node:net";
import { Socket as DatagramSocket } from "node:dgram";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Core } from "@strapi/strapi";
import ts from "typescript";
import { vi } from "vitest";

const backendRequire = createRequire(__filename);
const backendDirectory = path.resolve(__dirname, "../..");

interface CachedTranspilation {
  sourceHash: string;
  outputText: string;
}

// Keep compiled text in this module only; every fixture still gets fresh files.
const sourceTranspilationCache = new Map<string, CachedTranspilation>();

interface DisposableStrapi {
  directory: string;
  load(): Promise<Core.Strapi>;
  stop(): Promise<void>;
  destroy(): Promise<void>;
}

interface DisposableStrapiOptions {
  sourceBackendDirectory?: string;
  databaseSnapshot?: string;
}

async function transpileSource(
  sourcePath: string,
  sourceBackendDirectory: string,
  cache: Map<string, CachedTranspilation> | null,
): Promise<string> {
  const source = await readFile(sourcePath);
  const sourceHash = cache
    ? createHash("sha256").update(source).digest("hex")
    : undefined;
  const cached = cache?.get(sourcePath);
  if (cached && cached.sourceHash === sourceHash) return cached.outputText;

  const { outputText, diagnostics } = ts.transpileModule(
    source.toString("utf8"),
    {
      fileName: sourcePath,
      reportDiagnostics: true,
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2019,
        esModuleInterop: true,
      },
    },
  );
  if (diagnostics?.length) {
    throw new Error(
      ts.formatDiagnosticsWithColorAndContext(diagnostics, {
        getCanonicalFileName: (fileName) => fileName,
        getCurrentDirectory: () => sourceBackendDirectory,
        getNewLine: () => "\n",
      }),
    );
  }
  if (cache && sourceHash !== undefined) {
    cache.set(sourcePath, { sourceHash, outputText });
  }
  return outputText;
}

async function compileSource(
  sourceDirectory: string,
  targetDirectory: string,
  sourceBackendDirectory: string,
  cache: Map<string, CachedTranspilation> | null,
): Promise<void> {
  await mkdir(targetDirectory, { recursive: true });
  for (const entry of await readdir(sourceDirectory, { withFileTypes: true })) {
    const sourcePath = path.join(sourceDirectory, entry.name);
    const targetPath = path.join(targetDirectory, entry.name);
    if (entry.isDirectory()) {
      if (sourcePath !== path.join(sourceBackendDirectory, "src/admin")) {
        await compileSource(
          sourcePath,
          targetPath,
          sourceBackendDirectory,
          cache,
        );
      }
    } else if (entry.name.endsWith(".ts")) {
      const outputText = await transpileSource(
        sourcePath,
        sourceBackendDirectory,
        cache,
      );
      await writeFile(targetPath.replace(/\.ts$/, ".js"), outputText);
    } else {
      await copyFile(sourcePath, targetPath);
    }
  }
}

async function readValidatedDependencies(
  sourceBackendDirectory: string,
): Promise<Record<string, string>> {
  const selected = JSON.parse(
    await readFile(path.join(sourceBackendDirectory, "package.json"), "utf8"),
  );
  const current = JSON.parse(
    await readFile(path.join(backendDirectory, "package.json"), "utf8"),
  );
  // The local first-party package and Vitest are intentional non-runtime differences.
  for (const [name, version] of Object.entries(selected.dependencies)) {
    if (name === "vitest" || name === "@kjg/booking-completion") continue;
    const installed = backendRequire(`${name}/package.json`).version;
    if (version !== current.dependencies[name] || version !== installed) {
      throw new Error(
        `Unsupported rehearsal runtime mismatch: ${name} ${version} / ${installed}`,
      );
    }
  }
  return selected.dependencies;
}

async function writeConfiguration(
  directory: string,
  sourceBackendDirectory: string,
  dependencies: Record<string, string>,
): Promise<void> {
  const usesCurrentSource = sourceBackendDirectory === backendDirectory;
  const graphqlPackage = "@strapi/plugin-graphql";
  const configDirectory = path.join(directory, "config");
  await mkdir(configDirectory);
  await mkdir(path.join(directory, "public/uploads"), { recursive: true });
  await writeFile(
    path.join(directory, "package.json"),
    JSON.stringify({
      name: "disposable-booking-integration",
      version: "0.0.0",
      private: true,
      strapi: { telemetryDisabled: true },
      // Exercise GraphQL discovery without auto-enabling unrelated plugins.
      dependencies: usesCurrentSource
        ? { [graphqlPackage]: dependencies[graphqlPackage] }
        : undefined,
    }),
  );
  const pluginSource = path.join(sourceBackendDirectory, "config/plugins.ts");
  const { outputText: pluginFactory } = ts.transpileModule(
    await readFile(pluginSource, "utf8"),
    { compilerOptions: { module: ts.ModuleKind.CommonJS } },
  );
  const pluginFactoryPath = path.join(directory, "plugin-factory.js");
  await writeFile(pluginFactoryPath, pluginFactory);
  const plugins = backendRequire(pluginFactoryPath).default({
    env: (_name: string, defaultValue: unknown) => defaultValue,
  });
  const configurations = {
    database: {
      connection: {
        client: "sqlite",
        connection: { filename: path.join(directory, "bookings.sqlite") },
        useNullAsDefault: true,
      },
    },
    server: {
      host: "127.0.0.1",
      port: 0,
      app: { keys: ["synthetic-app-key-one", "synthetic-app-key-two"] },
      cron: { enabled: false },
      transfer: { remote: { enabled: false } },
      logger: { updates: { enabled: false }, startup: { enabled: false } },
    },
    admin: {
      auth: { secret: "synthetic-admin-jwt-secret" },
      apiToken: { salt: "synthetic-api-token-salt" },
      transfer: { token: { salt: "synthetic-transfer-token-salt" } },
      secrets: { encryptionKey: "synthetic-encryption-key" },
      autoOpen: false,
    },
    plugins: {
      ...plugins,
      // Historical rehearsals do not exercise GraphQL startup.
      ...(!usesCurrentSource && { graphql: { enabled: false } }),
      cloud: { enabled: false },
      "users-permissions": {
        enabled: true,
        resolve: path.dirname(
          backendRequire.resolve(
            "@strapi/plugin-users-permissions/package.json",
          ),
        ),
        config: {
          ...plugins["users-permissions"]?.config,
          jwtSecret: "synthetic-user-jwt-secret",
        },
      },
      email: {
        config: {
          provider: backendRequire.resolve("@strapi/provider-email-nodemailer"),
          providerOptions: { jsonTransport: true },
        },
      },
    },
  };
  for (const [name, configuration] of Object.entries(configurations)) {
    await writeFile(
      path.join(configDirectory, `${name}.js`),
      `module.exports = ${JSON.stringify(configuration)};\n`,
    );
  }
  for (const name of ["api", "middlewares"]) {
    const { outputText } = ts.transpileModule(
      await readFile(
        path.join(sourceBackendDirectory, "config", `${name}.ts`),
        "utf8",
      ),
      { compilerOptions: { module: ts.ModuleKind.CommonJS } },
    );
    await writeFile(path.join(configDirectory, `${name}.js`), outputText);
  }
}

export async function createDisposableStrapi({
  sourceBackendDirectory = backendDirectory,
  databaseSnapshot,
}: DisposableStrapiOptions = {}): Promise<DisposableStrapi> {
  const directory = await mkdtemp(path.join(tmpdir(), "booking-strapi-"));
  const originalEnvironment = process.env;
  const originalDirectory = process.cwd();
  const originalStrapi = global.strapi;
  const listeners = process
    .eventNames()
    .map((event) => ({ event, callbacks: process.rawListeners(event) }));
  const externalEffects: string[] = [];
  let app: Core.Strapi | undefined;
  const rejectExternalEffect = (): never => {
    const message =
      "Network access or server listening forbidden in disposable Strapi";
    externalEffects.push(message);
    throw new Error(message);
  };
  const guards = [
    vi
      .spyOn(Socket.prototype, "connect")
      .mockImplementation(rejectExternalEffect),
    vi
      .spyOn(Server.prototype, "listen")
      .mockImplementation(rejectExternalEffect),
    vi
      .spyOn(DatagramSocket.prototype, "send")
      .mockImplementation(rejectExternalEffect),
    vi.spyOn(globalThis, "fetch").mockImplementation(rejectExternalEffect),
  ];

  async function stop(): Promise<void> {
    if (!app) return;
    const currentApp = app;
    app = undefined;
    try {
      await currentApp.destroy();
    } catch (error) {
      await currentApp.db.destroy();
      throw error;
    } finally {
      // Strapi 5.61.1 destroy removes every process listener, including Vitest's.
      process.removeAllListeners();
      for (const { event, callbacks } of listeners) {
        for (const callback of callbacks) {
          process.on(event, callback as (...args: unknown[]) => void);
        }
      }
    }
  }

  async function destroy(): Promise<void> {
    try {
      await stop();
      if (externalEffects.length) throw new Error(externalEffects.join("\n"));
    } finally {
      for (const guard of guards) guard.mockRestore();
      process.env = originalEnvironment;
      process.chdir(originalDirectory);
      global.strapi = originalStrapi;
      await rm(directory, { recursive: true, force: true });
    }
  }

  try {
    // Set before requiring Strapi: its configuration module loads dotenv at import time.
    process.env = {
      NODE_ENV: "test",
      EXTERNAL_FRONTEND_URL: "https://booking.example.invalid",
      PUBLIC_EXTERNAL_API_BASE_URL: "https://api.example.invalid",
      ENV_PATH: path.join(directory, "absent.env"),
      HOME: directory,
      XDG_CONFIG_HOME: path.join(directory, ".config"),
      TMPDIR: directory,
      STRAPI_TELEMETRY_DISABLED: "true",
      STRAPI_DISABLE_EE: "true",
    };
    process.chdir(directory);
    const dependencies = await readValidatedDependencies(
      sourceBackendDirectory,
    );
    await symlink(
      path.join(backendDirectory, "node_modules"),
      path.join(directory, "node_modules"),
      "dir",
    );
    await compileSource(
      path.join(sourceBackendDirectory, "src"),
      path.join(directory, "src"),
      sourceBackendDirectory,
      sourceTranspilationCache,
    );
    const migrationsDirectory = path.join(
      sourceBackendDirectory,
      "database/migrations",
    );
    const migrations = await stat(migrationsDirectory).catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return null;
        throw error;
      },
    );
    if (migrations) {
      await compileSource(
        migrationsDirectory,
        path.join(directory, "database/migrations"),
        sourceBackendDirectory,
        null,
      );
    }
    await writeConfiguration(directory, sourceBackendDirectory, dependencies);
    if (databaseSnapshot) {
      await copyFile(databaseSnapshot, path.join(directory, "bookings.sqlite"));
    }
    return {
      directory,
      async load(): Promise<Core.Strapi> {
        await stop();
        const { createStrapi } = backendRequire(
          "@strapi/strapi",
        ) as typeof import("@strapi/strapi");
        app = createStrapi({
          appDir: directory,
          distDir: directory,
          serveAdminPanel: false,
        });
        await app.load();
        // Bootstrap constructs only an in-memory JSON transport; fixture sends fail closed.
        app.plugin("email").provider = {
          async send(): Promise<never> {
            throw new Error("Unexpected integration email");
          },
        };
        return app;
      },
      stop,
      destroy,
    };
  } catch (error) {
    await destroy();
    throw error;
  }
}
