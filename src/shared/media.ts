// Files a chat shows inline instead of as a link: extension -> MIME type. The server serves only these.
export const MEDIA: Record<string, string> = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", avif: "image/avif", bmp: "image/bmp", ico: "image/x-icon", svg: "image/svg+xml",
  mp4: "video/mp4", m4v: "video/mp4", webm: "video/webm", mov: "video/quicktime", ogv: "video/ogg",
  mp3: "audio/mpeg", wav: "audio/wav", ogg: "audio/ogg", oga: "audio/ogg", m4a: "audio/mp4", flac: "audio/flac", aac: "audio/aac",
};

const ext = (path: string) => /\.(\w+)$/.exec(path.split(/[?#]/)[0]!)?.[1]?.toLowerCase() ?? "";
export const mimeOf = (path: string): string | undefined => MEDIA[ext(path)];
/** "image" | "video" | "audio", or undefined for anything else. */
export const mediaKind = (path: string) => mimeOf(path)?.split("/")[0] as "image" | "video" | "audio" | undefined;
