// Microsoft Teams (P2.7, ADR 0033): who may frame the app, and the Teams app package manifest.
// Pure: unit tested, and used by both the proxy and `mise run teams:package`.

/** the hosts Teams runs tabs from (web, desktop, mobile, Outlook and the Microsoft 365 app) */
export const TEAMS_FRAME_ANCESTORS = [
  "https://teams.microsoft.com",
  "https://*.teams.microsoft.com",
  "https://teams.cloud.microsoft",
  "https://*.cloud.microsoft",
  "https://*.office.com",
  "https://*.microsoft365.com",
  "https://outlook.office.com",
  "https://outlook.office365.com",
  "https://*.skype.com",
];

/** framing headers for every page: nobody frames us, unless Teams is on */
export function frameHeaders(teamsEnabled: boolean): Record<string, string> {
  if (!teamsEnabled)
    return { "X-Frame-Options": "DENY", "Content-Security-Policy": "frame-ancestors 'none'" };
  // X-Frame-Options can't list several origins, so only the CSP speaks
  return {
    "Content-Security-Policy": `frame-ancestors 'self' ${TEAMS_FRAME_ANCESTORS.join(" ")}`,
  };
}

export type ManifestInput = { appId: string; appUrl: string; version: string };

/** Teams app manifest v1.19: a personal app (sidebar) and a tab for chats, channels, meetings */
export function buildManifest({ appId, appUrl, version }: ManifestInput) {
  const url = new URL(appUrl);
  if (url.protocol !== "https:") throw new Error("Teams needs an https APP_URL");
  const base = url.origin;
  return {
    $schema:
      "https://developer.microsoft.com/en-us/json-schemas/teams/v1.19/MicrosoftTeams.schema.json",
    manifestVersion: "1.19",
    version,
    id: appId,
    developer: {
      name: "Sabbora",
      websiteUrl: base,
      privacyUrl: base,
      termsOfUseUrl: base,
    },
    name: { short: "Sabbora", full: "Sabbora whiteboards" },
    description: {
      short: "Whiteboards with Markdown and diagrams, right in Teams.",
      full: "Open your Sabbora boards from the Teams sidebar, or pin a board as a tab in a chat, channel or meeting. Everyone sees the same board live, with the access they have in Sabbora.",
    },
    icons: { color: "color.png", outline: "outline.png" },
    accentColor: "#6965DB",
    staticTabs: [
      {
        entityId: "boards",
        name: "Boards",
        contentUrl: `${base}/teams/tab`,
        websiteUrl: base,
        scopes: ["personal"],
      },
    ],
    configurableTabs: [
      {
        configurationUrl: `${base}/teams/config`,
        canUpdateConfiguration: true,
        scopes: ["team", "groupChat"],
        context: [
          "channelTab",
          "privateChatTab",
          "meetingChatTab",
          "meetingDetailsTab",
          "meetingSidePanel",
          "meetingStage",
        ],
      },
    ],
    permissions: ["identity"],
    validDomains: [url.host],
  };
}

/** the board a tab shows: /teams/tab?board=<id>, or the boards list */
export function tabTarget(board: string | null): string {
  return board && /^[A-Za-z0-9_-]{1,100}$/.test(board) ? `/s/${board}` : "/";
}
