/** A path with the home folder as `~`, on macOS (/Users/x), Linux (/home/x) and Windows (C:\Users\x). Display only. */
export const tildePath = (path: string) => path.replace(/^(\/Users\/[^/]+|\/home\/[^/]+|[A-Za-z]:[\\/]Users[\\/][^\\/]+)/, "~");

/** The last folder name of a path, with either separator. */
export const baseName = (path: string) => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;
