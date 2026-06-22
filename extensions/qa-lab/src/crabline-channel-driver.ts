// Qa Lab plugin module models Crabline fake-provider channel-driver metadata.
import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type {
  CrablineFakeProviderChannel,
  CrablineFakeProviderManifest,
  StartedOpenClawCrablineAdapter,
} from "crabline";
import { fetchWithSsrFGuard } from "openclaw/plugin-sdk/ssrf-runtime";

export type QaCrablineChannelId = CrablineFakeProviderChannel;

export type QaCrablineChannelDriverSelection = {
  channel: QaCrablineChannelId;
  channelDriver: "crabline";
  capabilityMatrixPath: typeof QA_CRABLINE_CHANNEL_CAPABILITY_MATRIX_PATH;
  smokeArtifactPath: typeof QA_CRABLINE_CHANNEL_SMOKE_PATH;
};

export const QA_CRABLINE_CHANNEL_CAPABILITY_MATRIX_PATH =
  "crabline-fake-provider-capabilities.json";
export const QA_CRABLINE_CHANNEL_SMOKE_PATH = "crabline-fake-provider-smoke.json";
export const QA_CRABLINE_MANIFEST_PATH = "crabline-fake-provider-server.json";
export const QA_CRABLINE_DEFAULT_CHANNEL = "telegram";

type CrablineRuntimeModule = {
  CRABLINE_FAKE_PROVIDER_CHANNELS: readonly string[];
  isCrablineFakeProviderChannel: (value: string) => value is CrablineFakeProviderChannel;
  startOpenClawCrablineAdapter: (params: {
    channel: CrablineFakeProviderChannel;
    openclawConfig?: Record<string, unknown>;
    recorderPath?: string;
  }) => Promise<StartedOpenClawCrablineAdapter>;
};

export type QaCrablineChannelDriverSmokeResult = {
  capabilityReport: unknown;
  manifestPath: string;
  smoke: unknown;
};

async function loadCrablineRuntime(
  env: NodeJS.ProcessEnv = process.env,
): Promise<CrablineRuntimeModule> {
  const explicitRuntime = env.OPENCLAW_QA_CRABLINE_RUNTIME?.trim();
  if (explicitRuntime) {
    return (await import(
      pathToFileURL(path.resolve(explicitRuntime)).href
    )) as unknown as CrablineRuntimeModule;
  }
  return (await import("crabline")) as unknown as CrablineRuntimeModule;
}

async function readSupportedCrablineChannels(
  env: NodeJS.ProcessEnv = process.env,
): Promise<QaCrablineChannelId[]> {
  const runtime = await loadCrablineRuntime(env);
  return runtime.CRABLINE_FAKE_PROVIDER_CHANNELS.filter((channel) =>
    runtime.isCrablineFakeProviderChannel(channel),
  );
}

export async function normalizeQaCrablineChannel(
  input?: string | null,
  env?: NodeJS.ProcessEnv,
): Promise<QaCrablineChannelId> {
  const normalized = input?.trim().toLowerCase() || QA_CRABLINE_DEFAULT_CHANNEL;
  const supportedChannels = await readSupportedCrablineChannels(env ?? process.env);
  if (supportedChannels.includes(normalized as QaCrablineChannelId)) {
    return normalized as QaCrablineChannelId;
  }
  throw new Error(
    `--channel must be one of ${supportedChannels.join(", ")} for --channel-driver crabline, got "${input}".`,
  );
}

export async function resolveQaCrablineChannelDriverSelection(params: {
  channel?: string | null;
  env?: NodeJS.ProcessEnv;
}): Promise<QaCrablineChannelDriverSelection> {
  const channel = await normalizeQaCrablineChannel(params.channel, params.env);
  return {
    channel,
    channelDriver: "crabline",
    capabilityMatrixPath: QA_CRABLINE_CHANNEL_CAPABILITY_MATRIX_PATH,
    smokeArtifactPath: QA_CRABLINE_CHANNEL_SMOKE_PATH,
  };
}

async function probeCrablineTelegramServer(manifest: CrablineFakeProviderManifest) {
  if (manifest.provider !== "telegram") {
    throw new Error(`Crabline fake-provider smoke does not support ${String(manifest.provider)}.`);
  }
  const { response, release } = await fetchWithSsrFGuard({
    url: `${manifest.endpoints.apiRoot}/bot${manifest.botToken}/getMe`,
    policy: { allowPrivateNetwork: true },
    auditContext: "qa-lab-crabline-telegram-smoke",
  });
  try {
    if (!response.ok) {
      throw new Error(`Crabline Telegram getMe probe failed with HTTP ${response.status}.`);
    }
    return await response.json();
  } finally {
    await release();
  }
}

export async function runQaCrablineChannelDriverSmoke(
  selection: QaCrablineChannelDriverSelection,
  params: {
    env?: NodeJS.ProcessEnv;
    outputDir: string;
  },
): Promise<QaCrablineChannelDriverSmokeResult> {
  const runtime = await loadCrablineRuntime(params.env ?? process.env);
  const manifestPath = path.join(params.outputDir, QA_CRABLINE_MANIFEST_PATH);
  const recorderPath = path.join(
    params.outputDir,
    "artifacts",
    "crabline",
    `${selection.channel}-fake-provider.jsonl`,
  );
  await fs.mkdir(path.dirname(recorderPath), { recursive: true });
  const adapter = await runtime.startOpenClawCrablineAdapter({
    channel: selection.channel,
    openclawConfig: {},
    recorderPath,
  });
  try {
    await fs.writeFile(manifestPath, `${JSON.stringify(adapter.manifest, null, 2)}\n`, "utf8");
    const probe = await probeCrablineTelegramServer(adapter.manifest);
    const supportedChannels = await readSupportedCrablineChannels(params.env ?? process.env);
    return {
      capabilityReport: {
        result: {
          driver: "crabline",
          supportedChannels,
          selectedChannel: selection.channel,
        },
      },
      manifestPath: path.basename(manifestPath),
      smoke: {
        manifestPath: path.basename(manifestPath),
        result: {
          ok: true,
          probe,
          provider: adapter.manifest.provider,
          endpoints: adapter.manifest.endpoints,
          recorderPath: path.relative(params.outputDir, adapter.manifest.recorderPath),
        },
      },
    };
  } finally {
    await adapter.close();
  }
}

export function createQaCrablineChannelReportNotes(
  selection: QaCrablineChannelDriverSelection | null | undefined,
): string[] {
  if (!selection) {
    return [];
  }

  return [
    `Channel driver: ${selection.channelDriver} fake provider for ${selection.channel}.`,
    `Channel capability report: ${selection.capabilityMatrixPath}.`,
    `Channel driver smoke: ${selection.smokeArtifactPath}.`,
    "Crabline starts local provider-shaped servers; OpenClaw uses its normal channel adapter against those endpoints.",
  ];
}
