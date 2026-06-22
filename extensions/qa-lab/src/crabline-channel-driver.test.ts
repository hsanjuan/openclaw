// Qa Lab tests cover Crabline fake-provider channel-driver metadata behavior.
import fs from "node:fs/promises";
import path from "node:path";
import { withTempDir } from "openclaw/plugin-sdk/test-env";
import { describe, expect, it } from "vitest";
import {
  QA_CRABLINE_MANIFEST_PATH,
  runQaCrablineChannelDriverSmoke,
  resolveQaCrablineChannelDriverSelection,
} from "./crabline-channel-driver.js";

describe("crabline channel driver metadata", () => {
  it("resolves the Telegram fake-provider channel driver", async () => {
    const selection = await resolveQaCrablineChannelDriverSelection({
      channel: "telegram",
    });

    expect(selection).toEqual({
      capabilityMatrixPath: "crabline-fake-provider-capabilities.json",
      channel: "telegram",
      channelDriver: "crabline",
      smokeArtifactPath: "crabline-fake-provider-smoke.json",
    });
  });

  it("defaults to Telegram and rejects channels without a Crabline fake server", async () => {
    await expect(resolveQaCrablineChannelDriverSelection({})).resolves.toMatchObject({
      channel: "telegram",
      channelDriver: "crabline",
    });
    await expect(
      resolveQaCrablineChannelDriverSelection({
        channel: "slack",
      }),
    ).rejects.toThrow(
      '--channel must be one of telegram for --channel-driver crabline, got "slack"',
    );
  });

  it("smokes the selected Crabline fake provider server", async () => {
    await withTempDir("qa-crabline-driver-", async (outputDir) => {
      const result = await runQaCrablineChannelDriverSmoke(
        {
          capabilityMatrixPath: "crabline-fake-provider-capabilities.json",
          channel: "telegram",
          channelDriver: "crabline",
          smokeArtifactPath: "crabline-fake-provider-smoke.json",
        },
        {
          outputDir,
        },
      );

      expect(result.capabilityReport).toMatchObject({
        result: {
          driver: "crabline",
          selectedChannel: "telegram",
          supportedChannels: ["telegram"],
        },
      });
      expect(result.smoke).toMatchObject({
        result: {
          ok: true,
          provider: "telegram",
          probe: {
            ok: true,
            result: {
              is_bot: true,
              username: "crabline_bot",
            },
          },
        },
      });

      const manifest = JSON.parse(
        await fs.readFile(path.join(outputDir, QA_CRABLINE_MANIFEST_PATH), "utf8"),
      ) as { provider?: string };
      expect(manifest.provider).toBe("telegram");
    });
  });
});
