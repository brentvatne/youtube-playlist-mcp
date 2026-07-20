import { getAccessToken } from "./auth";
import { formatDuration, parseIsoDuration } from "./util";

const API_BASE = "https://www.googleapis.com/youtube/v3";

export class YouTubeApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public reason?: string,
  ) {
    super(message);
    this.name = "YouTubeApiError";
  }
}

async function api(
  method: "GET" | "POST" | "PUT" | "DELETE",
  path: string,
  query: Record<string, string | number | undefined> = {},
  body?: object,
): Promise<any> {
  const token = await getAccessToken();
  const url = new URL(`${API_BASE}${path}`);
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined) url.searchParams.set(key, String(value));
  }
  const res = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 204) return {}; // successful delete
  const data: any = await res.json().catch(() => null);
  if (!res.ok) {
    const reason = data?.error?.errors?.[0]?.reason;
    const message = data?.error?.message ?? res.statusText;
    throw new YouTubeApiError(
      `YouTube API ${method} ${path} failed (${res.status}${reason ? `, ${reason}` : ""}): ${message}`,
      res.status,
      reason,
    );
  }
  return data;
}

export async function listMyPlaylists(params: { pageToken?: string }) {
  const data = await api("GET", "/playlists", {
    part: "snippet,contentDetails,status",
    mine: "true",
    maxResults: 50,
    pageToken: params.pageToken,
  });
  return {
    totalPlaylists: data.pageInfo?.totalResults,
    nextPageToken: data.nextPageToken,
    playlists: (data.items ?? []).map((item: any) => ({
      id: item.id,
      title: item.snippet?.title,
      description: item.snippet?.description || undefined,
      privacy: item.status?.privacyStatus,
      itemCount: item.contentDetails?.itemCount,
      createdAt: item.snippet?.publishedAt,
      url: `https://www.youtube.com/playlist?list=${item.id}`,
    })),
  };
}

// One page (50) of playlist items, enriched via videos.list so unavailable
// (deleted/private) videos, durations, and view counts are visible for analysis.
export async function getPlaylistItems(params: { playlistId: string; pageToken?: string }) {
  const data = await api("GET", "/playlistItems", {
    part: "snippet,contentDetails",
    playlistId: params.playlistId,
    maxResults: 50,
    pageToken: params.pageToken,
  });
  const items: any[] = data.items ?? [];

  const videoIds = [...new Set(items.map((i) => i.contentDetails?.videoId).filter(Boolean))];
  const videoById = new Map<string, any>();
  if (videoIds.length > 0) {
    const videos = await api("GET", "/videos", {
      part: "contentDetails,statistics,status",
      id: videoIds.join(","),
      maxResults: 50,
    });
    for (const video of videos.items ?? []) videoById.set(video.id, video);
  }

  return {
    totalItems: data.pageInfo?.totalResults,
    nextPageToken: data.nextPageToken,
    items: items.map((item: any) => {
      const videoId = item.contentDetails?.videoId;
      const video = videoById.get(videoId);
      const seconds = parseIsoDuration(video?.contentDetails?.duration);
      // videos.list omits deleted videos and other people's private videos;
      // the playlist item title is the only remaining signal.
      const title: string = item.snippet?.title ?? "";
      const status = video
        ? (video.status?.privacyStatus ?? "public")
        : title === "Deleted video"
          ? "deleted"
          : title === "Private video"
            ? "private"
            : "unavailable";
      return {
        playlistItemId: item.id,
        videoId,
        position: item.snippet?.position,
        title,
        channel: item.snippet?.videoOwnerChannelTitle,
        addedAt: item.snippet?.publishedAt,
        videoPublishedAt: item.contentDetails?.videoPublishedAt,
        duration: formatDuration(seconds),
        durationSeconds: seconds,
        viewCount: video?.statistics?.viewCount ? Number(video.statistics.viewCount) : undefined,
        status,
        url: videoId ? `https://www.youtube.com/watch?v=${videoId}` : undefined,
      };
    }),
  };
}

// Deletes are sequential and cost 50 quota units each (10,000/day default quota).
export async function removePlaylistItems(params: { playlistItemIds: string[] }) {
  const removed: string[] = [];
  const failed: { playlistItemId: string; error: string }[] = [];
  for (const id of params.playlistItemIds) {
    try {
      await api("DELETE", "/playlistItems", { id });
      removed.push(id);
    } catch (error) {
      failed.push({
        playlistItemId: id,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return { removedCount: removed.length, removed, failed: failed.length > 0 ? failed : undefined };
}

export async function addPlaylistItem(params: {
  playlistId: string;
  videoId: string;
  position?: number;
}) {
  const data = await api(
    "POST",
    "/playlistItems",
    { part: "snippet" },
    {
      snippet: {
        playlistId: params.playlistId,
        resourceId: { kind: "youtube#video", videoId: params.videoId },
        ...(params.position !== undefined ? { position: params.position } : {}),
      },
    },
  );
  return {
    playlistItemId: data.id,
    videoId: params.videoId,
    position: data.snippet?.position,
    title: data.snippet?.title,
  };
}

export async function updatePlaylist(params: {
  playlistId: string;
  title?: string;
  description?: string;
  privacyStatus?: "public" | "unlisted" | "private";
}) {
  // The update endpoint requires the full snippet, so merge with current values.
  const current = await api("GET", "/playlists", {
    part: "snippet,status",
    id: params.playlistId,
  });
  const existing = current.items?.[0];
  if (!existing) throw new Error(`Playlist ${params.playlistId} not found (or not yours).`);

  const data = await api(
    "PUT",
    "/playlists",
    { part: "snippet,status" },
    {
      id: params.playlistId,
      snippet: {
        title: params.title ?? existing.snippet.title,
        description: params.description ?? existing.snippet.description,
      },
      status: { privacyStatus: params.privacyStatus ?? existing.status.privacyStatus },
    },
  );
  return {
    id: data.id,
    title: data.snippet?.title,
    description: data.snippet?.description || undefined,
    privacy: data.status?.privacyStatus,
  };
}
