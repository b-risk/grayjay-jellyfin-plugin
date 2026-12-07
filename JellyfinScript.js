let config = {};
const PLATFORM = "Jellyfin";
const VIDEO_QUALITY_PRESETS = [
  { name: "1080p 30 Mbps", maxHeight: 1080, maxBitrate: 30_000_000 },
  { name: "1080p 8 Mbps", maxHeight: 1080, maxBitrate: 8_000_000 },
  { name: "720p 4 Mbps", maxHeight: 720, maxBitrate: 4_000_000 },
  { name: "480p 2 Mbps", maxHeight: 480, maxBitrate: 2_000_000 },
  { name: "360p 1 Mbps", maxHeight: 360, maxBitrate: 1_000_000 },
];

source.enable = enable;
source.disable = disable;
source.searchSuggestions = searchSuggestions;
source.getHome = getHome;
source.isContentDetailsUrl = isContentDetailsUrl;
source.getContentDetails = getContentDetails;
source.isChannelUrl = isChannelUrl;
source.getChannel = getChannel;
source.getChannelContents = getChannelContents;
source.getChannelCapabilities = getChannelCapabilities;
source.getSearchChannelContentsCapabilities = getSearchChannelContentsCapabilities;
source.searchChannelContents = searchChannelContents;
source.getChannelPlaylists = getChannelPlaylists;
source.isPlaylistUrl = isPlaylistUrl;
source.getPlaylist = getPlaylist;
source.searchSuggestions = searchSuggestions;
source.getSearchCapabilities = getSearchCapabilities;
source.search = search;
source.searchChannels = searchChannels;
source.searchPlaylists = searchPlaylists;
source.searchChannelVideos = searchChannelVideos;
source.getSearchChannelVideoCapabilities = getSearchChannelVideoCapabilities;
source.getComments = getComments;
source.getSubComments = getSubComments;
source.getContentChapters = getContentChapters;
source.getContentRecommendations = getContentRecommendations;
source.getUserPlaylists = getUserPlaylists;
source.getUserSubscriptions = getUserSubscriptions;
source.requestAuth = requestAuth;

class JellyfinContentPager extends ContentPager {
  constructor({ url, type, limit = 20, errorMessage = "Could not fetch items" }) {
    let baseUrl;

    if (url instanceof URL) {
      baseUrl = url;
    } else {
      baseUrl = new URL(url);
    }

    baseUrl.searchParams.set('limit', limit);

    // Fix sorting for music albums
    if (type == "MusicAlbum") {
      baseUrl.searchParams.set('sortBy', 'IndexNumber');
    }

    let body = simpleJsonGet(baseUrl.toString(), errorMessage).body;
    let items = body.Items;
    let authorCache = {};
    let authors = extractAuthors(items, authorCache);
    let entries = formatEntries({ items, authors });
    // let entries = body.Items.map(formatItem);

    const totalItemCount = body.TotalRecordCount;
    super(entries, entries.length < totalItemCount);

    this.url = baseUrl;
    this.limit = limit;
    this.errorMessage = errorMessage;
    this.totalItemCount = totalItemCount;
    this.currentIndex = 0;
    this.authorCache = authorCache;
  }

  nextPage() {
    this.currentIndex += this.limit;
    this.url.searchParams.set('startIndex', this.currentIndex);

    let body = simpleJsonGet(this.url.toString(), this.errorMessage).body;
    let items = body.Items;
    let authors = extractAuthors(items, this.authorCache);
    this.results = formatEntries({ items, authors });
    this.hasMore = this.currentIndex + this.results.length < this.totalItemCount;

    return this;
  }
}

class JellyfinSearchContentPager extends ContentPager {
  // TODO: Do something with these filter options
  constructor({ url = toUrl('/Search/Hints'), query, type, order, filters, channelId, errorMessage = "Search failed", limit = 20 }) {
    let searchUrl = new URL(url);
    searchUrl.searchParams.append("SearchTerm", query);

    const body = simpleJsonGet(searchUrl.toString(), errorMessage).body;
    const items = body.SearchHints.map((hint) => hint.Id);

    super([], items.length > 0);
    this.errorMessage = errorMessage;
    this.items = items;
    this.limit = limit;
    this.authorCache = {};
  }

  nextPage() {
    const requestedItems = this.items.slice(0, this.limit);
    const url = toUrl(`/Items?ids=${requestedItems.join(",")}&fields=DateCreated,PremiereDate`);
    let body = simpleJsonGet(url, this.errorMessage).body;
    let items = body.Items;
    let authors = extractAuthors(items, this.authorCache);
    this.results = formatEntries({ items, authors })
    this.items = this.items.slice(this.limit);
    this.hasMore = this.items.length > 0;

    return this;

  }
}

const SCRIPT_REVISION = "2026-12-07.1";

function enable(conf) {
  config = conf;
  debugLog("Jellyfin plugin script revision " + SCRIPT_REVISION + " enabled");
  return config;
};

function disable() { };

function getHome(continuationToken) {
  return new JellyfinContentPager({
    url: toUrl("/Shows/NextUp?fields=DateCreated"),
    errorMessage: "Could not fetch latest updates",
  });
};

function isContentDetailsUrl(url) {
  return urlTypeIn(url, ["Episode", "Movie", "Video", "Audio"]);
};

function getContentDetails(url) {
  const itemId = extractItemId(url);

  if (itemId == null) {
    throw new ScriptException("Could not parse item id from url");
  }

  if (!usesProxyAuth() && !isLoggedInSafe()) {
    throw new ScriptLoginRequiredException(
      "Log in to your Jellyfin server to browse its content",
    );
  }

  const playbackDetails = {
    DeviceProfile: {
      DirectPlayProfiles: [
        { Container: "mkv", VideoCodec: "h264", Type: "Video" },
        { Container: "mp4", VideoCodec: "h264", Type: "Video" },
        { Container: "webm", Type: "Audio" },
        { Container: "mp3", Type: "Audio" },
      ],
      TranscodingProfiles: [
        {
          // Classic MPEG-TS HLS: universally supported by players. The fmp4 variant
          // (Container "mp4") stalls some players between "details loaded" and playback.
          Container: "ts",
          Type: "Video",
          VideoCodec: "h264",
          AudioCodec: "aac",
          Protocol: "hls",
          BreakOnNonKeyFrames: false,
        },
        { Container: "mp3", Type: "Audio", AudioCodec: "aac", Protocol: "hls" },
      ],
    },
  };
  const playbackRequestPayloads = [
    playbackDetails,
    ...VIDEO_QUALITY_PRESETS.map((preset) => ({
      ...playbackDetails,
      MaxStreamingBitrate: preset.maxBitrate,
      MaxHeight: preset.maxHeight,
    })),
  ];

  const [details, ...playbackInfos] = batchedJSONRequests([
    { url: toUrl(`/Items/${itemId}?fields=DateCreated,Chapters`) },
    ...playbackRequestPayloads.map((payload) => ({
      url: toUrl(`/Items/${itemId}/PlaybackInfo`),
      body: JSON.stringify(payload),
    })),
  ]);
  const playbackVariants = playbackInfos.map((response, index) => ({
    preset: index === 0 ? null : VIDEO_QUALITY_PRESETS[index - 1],
    mediaSource: primaryMediaSource(response.body),
  }));
  const baselineMediaSource = playbackVariants[0]?.mediaSource;

  switch (details.body.Type) {
    case "Episode":
    case "Movie":
      return videoContent(details.body, playbackVariants, itemId);

    case "Audio":
      return audioContent(details.body, baselineMediaSource, itemId);
  }
};

// PLAYBACK URLS
// Player-facing urls need to be self-authenticating: the app's player fetches them
// itself (ExoPlayer on Android, a loopback proxy on desktop), outside the plugin's
// authenticated http client.
// - Direct play uses ?static=true so the player gets the original file with range
//   support; without it Jellyfin remuxes the file chunked, which breaks seeking and
//   duration display.
// - In proxy mode the token is known and is appended as api_key; in direct mode the
//   token lives in Grayjay's own auth storage and Jellyfin serves direct streams to
//   local-network clients, like its own web app does.
function streamUrl(path, params) {
  let url = new URL(toUrl(path));
  url.searchParams.set("static", "true");
  if (usesProxyAuth()) {
    url.searchParams.set("api_key", cfg().constants.token);
  }
  for (let key in params || {}) url.searchParams.set(key, params[key]);
  return url.toString();
}

function normalizeTranscodeUrl(transcodingUrl) {
  // Jellyfin emits paths like "/videos/<id>/master.m3u8?&DeviceId=..." - the empty
  // leading query parameter is harmless to browsers but some players dislike it
  let url = (transcodingUrl || "").replace(/^([^?]*)\?&/, "$1?");
  return toUrl(url);
}

function extractSources(details, mediaSource, itemId) {
  if (mediaSource == null) {
    return { sources: [], subtitles: [] };
  }

  let sources = [];
  const hls = mediaSource?.TranscodingUrl != null;

  // Use hls streams if media cannot be directly played
  if (hls) {
    sources.push(
      new HLSSource({
        url: normalizeTranscodeUrl(mediaSource.TranscodingUrl),
        duration: toDuration(mediaSource.RunTimeTicks),
        priority: true,
        requestModifier: { headers: mediaSource.RequiredHttpHeaders },
        language: unknownLanguage(),
      }),
    );
  } else {
    // Add each source individually if not possible
    for (const mediaStream of mediaSource.MediaStreams) {
      if (mediaStream.Type == "Video") {
        sources.push(
          new VideoUrlSource({
            codec: mediaStream.Codec || mediaStream.codec,
            name: mediaStream.DisplayTitle,
            width: mediaStream.Width,
            height: mediaStream.Height,
            duration: toDuration(mediaSource.RunTimeTicks),
            container: `video/${mediaSource.Container}`,
            url: streamUrl(`/Videos/${itemId}/stream`),
          }),
        );
      }

      if (mediaStream.Type == "Audio") {
        sources.push(
          new AudioUrlSource({
            name: mediaStream.DisplayTitle || mediaStream.Type,
            container: mediaStream.Container,
            codec: mediaStream.Codec,
            bitrate: mediaStream.BitRate,
            duration: toDuration(mediaSource.RunTimeTicks),
            url: streamUrl(`/Audio/${itemId}/stream`),
            language: unknownLanguage(),
          }),
        );
      }
    }
  }

  return { sources, subtitles: buildSubtitles(details, mediaSource) };
}

function primaryMediaSource(playbackInfo) {
  if (playbackInfo == null) return null;
  if (!Array.isArray(playbackInfo.MediaSources)) return null;
  if (playbackInfo.MediaSources.length === 0) return null;
  return playbackInfo.MediaSources[0];
}

function supportsDirectPlay(mediaSource) {
  return mediaSource?.SupportsDirectPlay === true || mediaSource?.TranscodingUrl == null;
}

function buildOriginalVideoSource(mediaSource, itemId) {
  const videoStream = (mediaSource?.MediaStreams || []).find((stream) => stream.Type == "Video");
  if (videoStream == null) return null;

  return new VideoUrlSource({
    codec: videoStream.Codec || videoStream.codec,
    name: "Original",
    width: videoStream.Width,
    height: videoStream.Height,
    duration: toDuration(mediaSource.RunTimeTicks),
    container: `video/${mediaSource.Container}`,
    url: streamUrl(`/Videos/${itemId}/stream`),
  });
}

function buildHlsVariantSource(mediaSource, preset) {
  if (mediaSource?.TranscodingUrl == null || preset == null) return null;

  return new HLSSource({
    name: preset.name,
    url: normalizeTranscodeUrl(mediaSource.TranscodingUrl),
    duration: toDuration(mediaSource.RunTimeTicks),
    priority: false,
    requestModifier: { headers: mediaSource.RequiredHttpHeaders },
  });
}

function dedupeSourcesByUrl(sources) {
  const seen = new Set();
  const result = [];

  for (const source of sources) {
    if (source == null || source.url == null) continue;
    if (seen.has(source.url)) continue;
    seen.add(source.url);
    result.push(source);
  }

  return result;
}

function buildSubtitles(details, mediaSource) {
  let subtitles = [];

  for (const mediaStream of mediaSource?.MediaStreams || []) {
    if (mediaStream.Type != "Subtitle") continue;

    const url = toUrl(
      `/Videos/${details.Id}/${mediaSource.Id}/Subtitles/${mediaStream.Index}/0/Stream.vtt`,
    );

    subtitles.push({
      name: mediaStream.DisplayTitle,
      url: url,
      format: "text/vtt",

      getSubtitles() {
        const resp = http.GET(url, authHeaders(), usesAuthClient());

        if (!resp.isOk) {
          throw new ScriptException(`Could not fetch subtitles [${resp.code}]`);
        }

        return resp.body;
      },
    });
  }

  return subtitles;
}

function buildVideoSources(playbackVariants, itemId) {
  const baselineMediaSource = playbackVariants[0]?.mediaSource;
  let sources = [];

  if (baselineMediaSource != null && supportsDirectPlay(baselineMediaSource)) {
    const originalSource = buildOriginalVideoSource(baselineMediaSource, itemId);
    if (originalSource != null) {
      sources.push(originalSource);
    }
  }

  for (const variant of playbackVariants) {
    if (variant.preset == null) continue;
    const source = buildHlsVariantSource(variant.mediaSource, variant.preset);
    if (source != null) {
      sources.push(source);
    }
  }

  if (sources.length === 0 && baselineMediaSource != null) {
    const { sources: fallbackSources } = extractSources({}, baselineMediaSource, itemId);
    sources = sources.concat(fallbackSources);
  }

  return dedupeSourcesByUrl(sources);
}

function audioContent(details, mediaSource, itemId) {
  let { sources } = extractSources(
    details,
    mediaSource,
    itemId,
  );

  const [author] = extractAuthors([details], {});

  return new PlatformVideoDetails({
    id: new PlatformID(PLATFORM, details.Id, cfg().id),
    author: author,
    name: details.Name,
    thumbnails: audioDetailThumbnails(details),
    dateTime:
      new Date(details.PremiereDate || details.DateCreated).getTime() / 1000,
    duration: toDuration(details.RunTimeTicks),
    viewCount: null,
    isLive: false,
    description: details.Overview || null,
    // Audio-only content, presented the way the SoundCloud plugin does it: an
    // un-muxed descriptor with empty video sources so the app plays it as music
    // and shows the artwork, instead of a black video player
    video: new UnMuxVideoSourceDescriptor([], sources),
    url: itemWebUrl(details.Id, "Audio"),
  });
}

function videoContent(details, playbackVariants, itemId) {
  const baselineMediaSource = playbackVariants[0]?.mediaSource;
  const subtitles = buildSubtitles(details, baselineMediaSource);
  const sources = buildVideoSources(playbackVariants, itemId);

  const [author] = extractAuthors([details], {});

  return new PlatformVideoDetails({
    id: new PlatformID(PLATFORM, details.Id, cfg().id),
    author: author,
    name: details.Name,
    thumbnails: itemThumbnails(details.Id),
    dateTime: new Date(details.PremiereDate || details.DateCreated).getTime() / 1000,
    duration: toDuration(details.RunTimeTicks),
    viewCount: null,
    isLive: false,
    description: details.Overview || null,
    subtitles: subtitles,
    video: new VideoSourceDescriptor(sources),
    url: itemWebUrl(details.Id, "Video"),
  });
}

function isChannelUrl(url) {
  return urlTypeIn(url, ["Series", "MusicArtist", "Person", "Studio", "Genre", "MusicGenre", "Channel"]);
};

// Channel types whose children are looked up through a query filter instead of
// ParentId (ParentId only works for containers like Series and folders).
const CHANNEL_QUERY_FILTERS = {
  Person: "PersonIds",
  MusicArtist: "AlbumArtistIds",
  Genre: "GenreIds",
  MusicGenre: "GenreIds",
  Studio: "StudioIds",
};

function channelContentsUrl(itemId, itemType) {
  const filter = CHANNEL_QUERY_FILTERS[itemType];
  if (filter != null) {
    // MusicArtist: a SoundCloud-like discography feed - every track the artist
    // appears on (including group releases), newest first. ArtistIds matches any
    // artist credit; AlbumArtistIds would miss featured/performance-only tracks.
    if (filter === "AlbumArtistIds") {
      return toUrl(`/Items?ArtistIds=${itemId}&IncludeItemTypes=Audio&Recursive=true&fields=AlbumId,PremiereDate&SortBy=PremiereDate&SortOrder=Descending`);
    }

    let url = toUrl(`/Items?${filter}=${itemId}&Recursive=true&SortBy=SortName`);
    // Person/Studio/Genre: keep videos and music only - Recursive over the whole
    // library would otherwise pull in playlists and folder items as well
    url = withQuery(url, { IncludeItemTypes: "Movie,Episode,Video,MusicVideo,Audio" });
    return url;
  }

  if (itemType === "Series") {
    // Seasons come through as playlists on the channel page (getChannelPlaylists);
    // the episodes of all seasons are the channel's videos.
    return toUrl(`/Shows/${itemId}/Episodes`);
  }

  return toUrl(`/Items?ParentId=${itemId}`);
}

// Series channel contents, ordered the way the Crunchyroll plugin does it:
// one page per season, newest season first (the specials season goes last), and
// episodes oldest-first inside each season - so playback order never jumps years.
function orderSeasons(seasons) {
  return (seasons || []).slice().sort((a, b) => {
    const ai = typeof a.IndexNumber === "number" ? a.IndexNumber : Number.MAX_SAFE_INTEGER;
    const bi = typeof b.IndexNumber === "number" ? b.IndexNumber : Number.MAX_SAFE_INTEGER;
    return bi - ai;
  });
}

class JellyfinSeriesPager extends ContentPager {
  constructor(seriesId, errorMessage = "Could not fetch Channel contents") {
    super([], false);
    this.seriesId = seriesId;
    this.errorMessage = errorMessage;
    this.authorCache = {};
    this.seasons = orderSeasons(
      simpleJsonGet(toUrl(`/Shows/${seriesId}/Seasons`), errorMessage).body.Items,
    );
    this.seasonIndex = 0;

    if (this.seasons.length > 0) {
      this.results = this.loadSeason(this.seasons[0]);
      this.seasonIndex = 1;
      this.hasMore = this.seasonIndex < this.seasons.length;
    }
  }

  loadSeason(season) {
    const body = simpleJsonGet(
      toUrl(`/Shows/${this.seriesId}/Episodes?seasonId=${season.Id}`),
      this.errorMessage,
    ).body;
    // Jellyfin returns a season's episodes oldest-first; the Crunchyroll plugin
    // shows them newest-first within the season (its toReversed() over a
    // chronological API list) - match that.
    const items = (body.Items || []).slice().reverse();
    const authors = extractAuthors(items, this.authorCache);
    return formatEntries({ items, authors });
  }

  nextPage() {
    const season = this.seasons[this.seasonIndex];
    this.seasonIndex += 1;
    this.results = this.loadSeason(season);
    this.hasMore = this.seasonIndex < this.seasons.length;
    return this;
  }
}

function getChannel(url) {
  const itemId = extractItemId(url);

  if (itemId == null) {
    throw new ScriptException("Could not parse channel id");
  }

  const item = simpleJsonGet(itemApiUrl(itemId)).body;
  const channel = formatItem(item);

  if (channel instanceof PlatformChannel) {
    return channel;
  }

  // Persons and other non-container types format as channels as well
  return new PlatformChannel({
    id: itemId(item),
    name: item.Name,
    description: item.Overview || null,
    thumbnail: channelThumbnail(item),
    banner: banner({ item }),
    url: itemWebUrl(item.Id, item.Type),
    subscribers: null,
    links: externalLinks(item),
  });
};

function getChannelContents(url, type, order, filters) {
  const itemId = extractItemId(url);

  if (itemId == null) {
    throw new ScriptException("Could not parse channel id");
  }

  let itemType = extractItemType(url);
  if (itemType == null) {
    itemType = simpleJsonGet(itemApiUrl(itemId)).body.Type;
  }

  if (itemType === "Series") {
    return new JellyfinSeriesPager(itemId);
  }

  return new JellyfinContentPager({
    type: itemType,
    url: channelContentsUrl(itemId, itemType),
    errorMessage: "Could not fetch Channel contents",
  });
};

function getChannelCapabilities() {
  return {
    types: [Type.Feed.Videos, Type.Feed.Mixed],
    sorts: [Type.Order.Chronological],
  };
};

function getSearchChannelContentsCapabilities() {
  return {
    types: [Type.Feed.Videos],
    sorts: [Type.Order.Chronological],
  };
};

function searchChannelContents(channelUrl, query, type, order, filters) {
  const itemId = extractItemId(channelUrl);
  if (itemId == null) {
    return new ContentPager([], false, {});
  }

  let itemType = extractItemType(channelUrl);
  if (itemType == null) {
    itemType = simpleJsonGet(itemApiUrl(itemId)).body.Type;
  }

  const baseUrl = new URL(channelContentsUrl(itemId, itemType));
  baseUrl.searchParams.set("searchTerm", query);

  return new JellyfinContentPager({
    type: itemType,
    url: baseUrl.toString(),
    errorMessage: "Channel search failed",
  });
};

// Seasons of a series and albums of an artist are the channel's playlists
function getChannelPlaylists(url) {
  const itemId = extractItemId(url);
  if (itemId == null) {
    return new ContentPager([], false, {});
  }

  let itemType = extractItemType(url);
  if (itemType == null) {
    itemType = simpleJsonGet(itemApiUrl(itemId)).body.Type;
  }

  let playlistUrl;
  if (itemType === "Series") {
    playlistUrl = toUrl(`/Shows/${itemId}/Seasons`);
  } else if (itemType === "MusicArtist") {
    playlistUrl = toUrl(`/Items?ArtistIds=${itemId}&Recursive=true&IncludeItemTypes=MusicAlbum&fields=PremiereDate,ProductionYear`);
  } else {
    return new ContentPager([], false, {});
  }

  const body = simpleJsonGet(playlistUrl, "Could not fetch channel playlists").body;
  let items = (body.Items || []).filter((item) => item.Type === "Season" || item.Type === "MusicAlbum");
  if (itemType === "Series") {
    items = orderSeasons(items);
  }
  const results = items.map((item) => formatItem(item)).filter((item) => item != null);

  return new ContentPager(results, false, {});
};

function isPlaylistUrl(url) {
  return urlTypeIn(url, ["Playlist", "ManualPlaylistsFolder", "PlaylistsFolder", "MusicAlbum", "Season", "Folder"]);
};

function getPlaylist(url) {
  let externalUrls = new Map();
  const itemId = extractItemId(url);

  if (itemId == null) {
    throw new ScriptException("Could not parse playlist id");
  }

  const item = simpleJsonGet(itemApiUrl(itemId), "Could not fetch playlist").body;
  const [author] = extractAuthors([item], {});

  const contents = new JellyfinContentPager({
    type: item.Type,
    url: toUrl(`/Items?ParentId=${item.Id}`),
  });

  return new PlatformPlaylistDetails({
    id: new PlatformID(PLATFORM, item.Id, cfg().id),
    name: item.Name,
    thumbnail: thumbnail({ item, query: { fillWidth: 240 } }),
    banner: banner({ item }),
    subscribers: null,
    description: item.Overview,
    url: itemWebUrl(item.Id, item.Type),
    links: externalUrls,
    author: author,
    contents: contents,
  });
};

function searchSuggestions(searchTerm) {
  try {
    const resp = simpleJsonGet(toUrl(`/Search/Hints?searchTerm=${encodeURIComponent(searchTerm)}`));

    return resp.body.SearchHints.map((item) => item.Name).filter(onlyUnique);
  } catch (e) {
    console.error(e);
    return [];
  }
};

function getSearchCapabilities() {
  return {
    types: [Type.Feed.Mixed, Type.Feed.Streams, Type.Feed.Videos],
    sorts: [],
  };
};

function getSearchChannelVideoCapabilities() {
  return {
    types: [Type.Feed.Videos],
    sorts: [],
  };
};

function searchChannelVideos(channelUrl, query, type, order, filters) {
  return searchChannelContents(channelUrl, query, type, order, filters);
};

function search(query, type, order, filters, channelId) {
  const url = toUrl('/Search/Hints?MediaTypes=Video,Audio')

  return new JellyfinSearchContentPager({ url, query, type, order, filters, channelId });
};

function searchChannels(query) {
  const url = toUrl('/Search/Hints?includeItemTypes=Channel,Genre,MusicArtist,MusicGenre,Person,Series,Studio')

  return new JellyfinSearchContentPager({ url, query });
};


// source.searchChannelContents = function (
//   channelUrl,
//   query,
//   type,
//   order,
//   filters,
// ) {
//   return new ParentPaginator(channelUrl, query, type, order, filters);
// };

function searchPlaylists(query, type, order, filters, channelId) {
  const url = toUrl('/Search/Hints?includeItemTypes=Folder,ManualPlaylistsFolder,MusicAlbum,Playlist,PlaylistsFolder,Season')

  return new JellyfinSearchContentPager({ url, query, type, order, filters, channelId })
};

// Jellyfin does not have comments AFAIK
function getComments(url) {
  return new CommentPager([], false, {});
};

function getSubComments(comment) {
  return new CommentPager([], false, {});
};


// CHAPTERS - Jellyfin stores named chapters per item
function getContentChapters(url) {
  const itemId = extractItemId(url);
  if (itemId == null) return [];

  const item = simpleJsonGet(toUrl(`/Items/${itemId}?fields=Chapters`), "Could not fetch chapters").body;
  const chapters = item.Chapters || [];
  if (chapters.length === 0) return [];

  const duration = toDuration(item.RunTimeTicks);
  return chapters.map((chapter, index) => {
    const timeStart = toDuration(chapter.StartPositionTicks);
    const timeEnd = index + 1 < chapters.length
      ? toDuration(chapters[index + 1].StartPositionTicks)
      : duration;
    return {
      name: chapter.Name || `Chapter ${index + 1}`,
      type: Type.Chapter.NORMAL,
      timeStart: timeStart,
      timeEnd: timeEnd,
    };
  });
};

// RECOMMENDATIONS - Jellyfin computes similar items
function getContentRecommendations(url) {
  const itemId = extractItemId(url);
  if (itemId == null) return new ContentPager([], false, {});

  return new JellyfinContentPager({
    url: toUrl(`/Items/${itemId}/Similar?limit=20`),
    errorMessage: "Could not fetch recommendations",
  });
};

// The user's own Jellyfin playlists ("Import own Playlists" roadmap item)
function getUserPlaylists() {
  if (!usesProxyAuth() && !isLoggedInSafe()) return [];

  const body = simpleJsonGet(
    toUrl("/Items?IncludeItemTypes=Playlist&Recursive=true"),
    "Could not fetch playlists",
  ).body;

  return (body.Items || [])
    .filter((item) => item.Type === "Playlist")
    .map((item) => itemWebUrl(item.Id, "Playlist"));
};

function getUserSubscriptions() {
  // Jellyfin has no channel subscriptions
  return [];
};

function requestAuth() {
  throw new LoginRequiredException("Open the Jellyfin source settings to log in");
};

// The app requires language as a string on audio sources (HLSSource / AudioUrlSource)
function unknownLanguage() {
  try {
    return Language.UNKNOWN;
  } catch (e) {
    return "unknown";
  }
}

// HELPERS
// Config access: the engine calls source.enable(config) on properly enabled
// instances, but evaluates the script (and lazy checks like isChannelUrl) on
// instances that were only initialized. The engine then provides plugin.config
// itself, so fall back to it - otherwise cfg().constants is undefined and every
// url builder throws "Cannot read properties of undefined (reading 'uri')".
function cfg() {
  if (config && config.constants) return config;
  try {
    if (typeof plugin !== "undefined" && plugin.config && plugin.config.constants) {
      config = plugin.config;
    }
  } catch (e) {
    // plugin is not declared in this runtime
  }
  return config;
}

// Two auth modes share this script:
// - proxy mode: the auth proxy baked the access token into constants.token; every
//   request carries the header itself.
// - direct mode: no token in the config - Grayjay's authenticated http client injects
//   the Authorization header it captured during the plugin's webview login
//   (authentication.loginUrl in the config).
function usesProxyAuth() {
  return Boolean(cfg().constants.token);
}

function usesAuthClient() {
  return !usesProxyAuth();
}

function debugLog(message) {
  try {
    bridge.log(message);
  } catch (e) {
    console.log(message);
  }
}

// bridge.isLoggedIn may not exist in every runtime; fail open so a missing bridge
// never blocks content.
function isLoggedInSafe() {
  try {
    return bridge.isLoggedIn();
  } catch (e) {
    return true;
  }
}

function authHeaders() {
  if (!usesProxyAuth()) {
    return {};
  }
  return {
    authorization: `MediaBrowser Token="${cfg().constants.token}", Client="${cfg().constants.client}", Version="${cfg().constants.version}", DeviceId="${cfg().constants.device_id}", Device="${cfg().constants.device_name}"`,
  };
}

function toUrl(path) {
  // The server url is often entered with a trailing slash while Jellyfin paths start
  // with one - Jellyfin 10.11 answers 404 to the doubled slash
  const base = (cfg().constants.uri || "").replace(/\/+$/, "");
  return `${base}/${path.replace(/^\/+/, "")}`;
}

function itemApiUrl(id) {
  return toUrl(`/Items/${id}`);
}

function itemWebUrl(id, type) {
  return toUrl(`/web/#/details?id=${id}&type=${type}`);
}

function parseUrlParts(url) {
  const parsed = new URL(url);
  const segments = parsed.pathname.split("/").filter((segment) => segment.length > 0);
  const query = parsed.searchParams;
  const hash = parsed.hash || "";
  let hashRoute = null;
  let hashParams = new URLSearchParams("");

  if (hash.startsWith("#/")) {
    const body = hash.slice(2);
    const [route, params] = body.split("?", 2);
    hashRoute = route;
    hashParams = new URLSearchParams(params || "");
  } else if (hash.startsWith("#!/")) {
    const body = hash.slice(3);
    const [route, params] = body.split("?", 2);
    hashRoute = route;
    hashParams = new URLSearchParams(params || "");
  } else if (url.includes("/web/#/details")) {
    const params = url.slice(url.indexOf("/web/#/details") + "/web/#/details".length);
    hashRoute = "details";
    hashParams = new URLSearchParams(params);
  } else if (url.includes("/web/index.html#!/details")) {
    const params = url.slice(url.indexOf("/web/index.html#!/details") + "/web/index.html#!/details".length);
    hashRoute = "details";
    hashParams = new URLSearchParams(params);
  }

  const id =
    (segments[0] === "Items" && segments.length > 1 ? segments[segments.length - 1] : null) ||
    query.get("id") ||
    hashParams.get("id") ||
    null;
  const type = query.get("type") || hashParams.get("type") || null;
  const kind =
    segments[0] === "Items"
      ? "items"
      : hashRoute === "details"
        ? "detailsHash"
        : "unknown";

  return {
    id: id && id.length > 0 ? id : null,
    type: type && type.length > 0 ? type : null,
    kind,
  };
}

function extractItemId(url) {
  return parseUrlParts(url).id;
}

function extractItemType(url) {
  return parseUrlParts(url).type;
}

function isKnownItemUrl(url) {
  const parts = parseUrlParts(url);
  return parts.kind === "items" || parts.kind === "detailsHash";
}

function simpleJsonGet(url, error) {
  // resp.body is read-only on the response host object, so parse without reassigning
  const resp = simpleGet(url, error);
  const parsed = JSON.parse(resp.body);
  return { code: resp.code, isOk: resp.isOk, url: resp.url, headers: resp.headers, body: parsed };
}

function simpleGet(url, error) {
  const resp = http.GET(url, authHeaders(), usesAuthClient());

  if (!resp.isOk) {
    throw new ScriptException(`${error} [${resp.code}]: ${(resp.body || "").substring(0, 120)}`);
  }

  return resp;
}

function batchedJSONRequests(requests, error) {
  // Inject content-type into all headers
  for (const request of requests) {
    request.headers = Object.assign(
      { "content-type": "application/json" },
      request.headers || {},
    );
  }
  const responses = batchedRequests(requests, error);

  // resp.body is read-only on the response host object, so build plain result objects
  return responses.map((response) => ({
    code: response.code,
    isOk: response.isOk,
    url: response.url,
    headers: response.headers,
    body: JSON.parse(response.body),
  }));
}

function batchedRequests(requests, error) {
  let client = http.batch();

  for (const request of requests) {
    const headers = Object.assign(authHeaders(), request.headers || {});
    const useAuth = usesAuthClient();

    if (request.body != null) {
      client.requestWithBody(
        request.method || "POST",
        request.url,
        request.body,
        headers,
        useAuth,
      );
    } else {
      client.request(request.method || "GET", request.url, headers, useAuth);
    }
  }

  const responses = client.execute();

  for (const response of responses) {
    if (!response.isOk) {
      throw new ScriptException(
        error || "Failed to request data from Jellyfin",
      );
    }
  }

  return responses;
}

function isType(url, types) {
  const typeParam = extractItemType(url);

  if (typeParam != null) {
    return types.includes(typeParam);
  }

  const itemId = extractItemId(url);
  const supportedUrl = isKnownItemUrl(url);

  if (itemId == null || !supportedUrl) {
    return false;
  }
  const resp = simpleJsonGet(
    itemApiUrl(itemId),
    "Could not fetch details",
  );

  return types.includes(resp.body.Type);
}

// Like isType, but never throws: the app calls the is*Url checks on arbitrary urls
// (issue #5), and a network failure there must not crash the app.
function urlTypeIn(url, types) {
  try {
    return isType(url, types);
  } catch (e) {
    debugLog("urlTypeIn: ignoring failed lookup for " + url + ": " + e);
    return false;
  }
}

function onlyUnique(value, index, array) {
  return array.indexOf(value) == index;
}

function map_push_duplicate(map, key, value, index) {
  let insertKey = key;

  if (index != null) {
    insertKey = insertKey + ` ${index}`;
  } else {
    index = 1;
  }

  if (map.has(insertKey)) {
    map_push_duplicate(map, key, value, index + 1);
  } else {
    map.set(insertKey, value);
  }
}

function toDuration(runTimeTicks) {
  return Math.round((runTimeTicks || 0) / 10_000_000);
}

function author(item) {
  return new PlatformAuthorLink(
    new PlatformID(PLATFORM, item.Id, cfg().id),
    item.Name,
    itemUrl(item),
    channelThumbnail(item)
  );
}

function itemThumbnails(itemId) {
  let url = new URL(toUrl(`/Items/${itemId}/Images/Primary`));
  url.searchParams.set("quality", "50");

  url.searchParams.set("fillWidth", "240");
  let url1 = url.toString();

  url.searchParams.set("fillWidth", "480");
  let url2 = url.toString();

  url.searchParams.set("quality", "50");
  url.searchParams.set("fillWidth", "720");
  let url3 = url.toString();

  url.searchParams.set("fillWidth", "1080");
  let url4 = url.toString();

  return new Thumbnails([
    new Thumbnail(url1, 240),
    new Thumbnail(url2, 480),
    new Thumbnail(url3, 720),
    new Thumbnail(url4, 1080),
  ]);
}

function taggedItemThumbnails(itemId, tag, imageType = "Primary") {
  let url = new URL(toUrl(`/Items/${itemId}/Images/${imageType}`));
  url.searchParams.set("tag", tag);
  url.searchParams.set("quality", "50");

  url.searchParams.set("fillWidth", "240");
  let url1 = url.toString();

  url.searchParams.set("fillWidth", "480");
  let url2 = url.toString();

  url.searchParams.set("fillWidth", "720");
  let url3 = url.toString();

  url.searchParams.set("fillWidth", "1080");
  let url4 = url.toString();

  return new Thumbnails([
    new Thumbnail(url1, 240),
    new Thumbnail(url2, 480),
    new Thumbnail(url3, 720),
    new Thumbnail(url4, 1080),
  ]);
}

function audioThumbnails(item) {
  if (item?.AlbumId && item?.AlbumPrimaryImageTag) {
    return taggedItemThumbnails(item.AlbumId, item.AlbumPrimaryImageTag);
  }
  if (item?.Id && item?.ImageTags?.Primary) {
    return taggedItemThumbnails(item.Id, item.ImageTags.Primary);
  }
  if (item?.AlbumId) {
    return itemThumbnails(item.AlbumId);
  }
  return itemThumbnails(item.Id);
}

function audioDetailThumbnails(details) {
  if (details?.AlbumId && details?.AlbumPrimaryImageTag) {
    return taggedItemThumbnails(details.AlbumId, details.AlbumPrimaryImageTag);
  }

  const primaryTag = details?.ImageTags?.Primary || details?.PrimaryImageTag;
  if (details?.Id && primaryTag) {
    return taggedItemThumbnails(details.Id, primaryTag);
  }

  return itemThumbnails(details.AlbumId || details.Id);
}

function urlId(url) {
  return extractItemId(url);
}

function parseItem(item) {
  switch (item.Type) {
    case "Episode":
    case "Movie":
      // case "MusicVideo":
      // case "Video":
      return new PlatformVideo({
        id: new PlatformID(PLATFORM, item.Id, cfg().id),
        name: item.Name,
        thumbnails: itemThumbnails(item.Id),
        // uploadDate: new Date(item.DateCreated).getTime() / 1000,
        url: itemWebUrl(item.Id, "Video"),
        duration: toDuration(item.RunTimeTicks),
        isLive: false,
      });

    case "Audio":
      // Cover art chain like the SoundCloud plugin: track's own image, else the
      // album's tagged image, else the album's image
      return new PlatformVideo({
        id: new PlatformID(PLATFORM, item.Id, cfg().id),
        name: item.Name,
        thumbnails: audioThumbnails(item),
        url: itemWebUrl(item.Id, "Audio"),
        duration: toDuration(item.RunTimeTicks),
        isLive: false,
      });
    case "AudioBook":
      return new PlatformVideo({
        id: new PlatformID(PLATFORM, item.Id, cfg().id),
        name: item.Name,
        thumbnails: itemThumbnails(item.Id),
        // uploadDate: new Date(item.DateCreated).getTime() / 1000,
        url: itemWebUrl(item.Id, "Audio"),
        duration: toDuration(item.RunTimeTicks),
        isLive: false,
      });


    // case "Channel":
    // case "LiveTvChannel":
    case "MusicArtist":
    // case "MusicGenre":
    // case "Person":
    case "Studio":
    case "Series":
      return new PlatformChannel({
        id: new PlatformID(PLATFORM, item.Id, cfg().id),
        name: item.Name,
        description: item.Overview || channelFallbackDescription(item),
        thumbnail: channelThumbnail(item),
        banner: banner({ item }),
        url: itemWebUrl(item.Id, item.Type),
        links: externalLinks(item),
      });
    // return new

    case "Playlist":
    case "Season":
    case "MusicAlbum":
      // case "Program":
      return new PlatformPlaylist({
        id: new PlatformID(PLATFORM, item.Id, cfg().id),
        name: item.Name,
        url: itemWebUrl(item.Id, item.Type),
        thumbnail: banner({ item }),
      });
  }
}

function extractAuthors(items, authors) {
  const authorIds = items.map(authorId);
  const uniqueIds = authorIds
    .filter(id => id != null)
    .filter(authorId => !(authorId in authors))
    .filter(onlyUnique);

  // Resolve from the cache (the same author usually covers every page of a series -
  // returning [] here made every page after the first lose its author entirely)
  if (uniqueIds.length > 0) {
    simpleJsonGet(toUrl(`/Items?Ids=${uniqueIds.join(",")}`))
      .body
      .Items
      .forEach((item) => authors[item.Id] = author(item));
  }

  return authorIds.map((id) => id && authors[id]);
}

function authorId(item) {
  const firstId = (value) =>
    Array.isArray(value) && value.length > 0 ? value[0].Id : null;

  switch (item.Type) {
    case "Episode":
    case "Season":
      return item.SeriesId;

    case "Audio":
    case "MusicAlbum":
      return firstId(item.AlbumArtists) || firstId(item.Artists);

    case "Movie":
      return firstId(item.Studios);

    default:
      return null;
  }
};

function formatEntries({ items, authors }) {
  return zip(items, authors)
    .map(([item, author]) => formatItem(item, author))
    .filter((entry) => entry != null);
}

function zip(...args) {
  const [first, ...rest] = args;

  return first.map((item, i) => {
    let acc = [item];
    rest.forEach((other) => acc.push(other[i]))
    return acc;
  });
}

function formatItem(item, author) {
  const url = itemWebUrl(item.Id, item.Type);

  switch (item.Type) {
    case "Folder":
    case "ManualPlaylistFolder":
    case "Playlist":
    case "PlaylistsFolder":
    case "MusicAlbum":
    case "Season":
      return new PlatformPlaylist({
        id: itemId(item),
        author: author || null,
        name: item.Name,
        url: url,
        thumbnail: banner({ item }),
        datetime: parseDate(item.PremiereDate || item.DateCreated),
        videoCount: item.ChildCount || null
      });

    case "Channel":
    case "Genre":
    case "MusicArtist":
    case "MusicGenre":
    // case "Person":
    case "Series":
    case "Studio":
      return new PlatformChannel({
        id: itemId(item),
        name: item.Name,
        description: item.Overview || item.Description || channelFallbackDescription(item),
        url: url,
        thumbnail: channelThumbnail(item),
        banner: banner({ item }),
        links: externalLinks(item),
      });

    case "Person":
      return new PlatformChannel({
        id: itemId(item),
        name: item.Name,
        description: item.Overview || channelFallbackDescription(item),
        url: url,
        thumbnail: thumbnail({ item, order: ["Primary", "Thumb"] }),
        banner: null,
        subscribers: null,
        links: externalLinks(item),
      });

    default:
      switch (item.MediaType) {
        case "Video":
        case "Audio": {
          const contentType = item.MediaType || item.Type;
          return new PlatformVideo({
            id: itemId(item),
            author: author || null,
            name: item.Name,
            // Audio tracks: album artwork via the SoundCloud-style fallback chain
            thumbnails: item.MediaType === "Audio" ? audioThumbnails(item) : itemThumbnails(item.Id),
            url: itemWebUrl(item.Id, contentType),
            duration: toDuration(item.RunTimeTicks),
            isLive: false,
            viewCount: item.UserData ? item.UserData.PlaybackCount : null,
            datetime: parseDate(item.PremiereDate || item.DateCreated),
        });
        }

      }
  };
  // Unknown types (rare hint results) are skipped instead of crashing the app
  debugLog("formatItem: skipping unsupported item type " + item.Type);
  return null;
}

// One consistent channel image everywhere: the same image type order and size for
// channel pages, author links on videos, and search results.
const CHANNEL_IMAGE_ORDER = ["Primary", "Thumb", "Logo"];

function channelThumbnail(item) {
  return thumbnail({ item, order: CHANNEL_IMAGE_ORDER, query: { fillWidth: 256 } });
}

// Libraries often carry bare studios/genres with no metadata at all - give the
// channel page something honest instead of an empty description.
function channelFallbackDescription(item) {
  const labels = {
    Studio: "Studio in your Jellyfin library",
    Genre: "Genre in your Jellyfin library",
    MusicGenre: "Genre in your Jellyfin library",
    Person: "Person in your Jellyfin library",
    MusicArtist: "Artist in your Jellyfin library",
    Series: "Series in your Jellyfin library",
  };
  return labels[item.Type] || null;
}

function externalLinks(item) {
  if (item.ExternalUrls == null) return null;
  return item.ExternalUrls.reduce((acc, link) => {
    acc[link.Name] = link.Url;
    return acc;
  }, {});
}

function itemId(item) {
  return new PlatformID(PLATFORM, item.Id, cfg().id);
}

function itemUrl({ Id, Type }) {
  return itemWebUrl(Id, Type)
}

function thumbnail({ item, order = ["Primary", "Logo", "Thumb"], query }) {
  let type;
  let tag;

  if (item.ImageTags != null) {
    type = order.find((type) => type in item.ImageTags);
    tag = item.ImageTags[type];
  } else {
    type = order.find((type) => `${type}ImageTag` in item);

    if (type == null) return null;

    tag = item[`${type}ImageTag`];
  }

  let url = toUrl(`/Items/${item.Id}/Images/${type}?tag=${tag}`);

  return withQuery(url, query);
}

function banner({ item, query }) {
  const backdropTag = (item.BackdropImageTags != null && item.BackdropImageTags.length > 0)
    ? item.BackdropImageTags[0]
    : null;

  if (backdropTag != null) {
    return withQuery(toUrl(`/Items/${item.Id}/Images/Backdrop/0?tag=${backdropTag}`), query);
  }

  const thumb = thumbnail({ item, query });
  if (thumb != null) return thumb;

  // No primary image either: fall back to a logo so items without artwork still show
  const logo = thumbnail({ item, order: ["Logo", "Thumb"], query });
  return logo;
}

function withQuery(url, query) {
  if (query == null) return url;

  let parsedUrl = new URL(url);
  for (let key in query) parsedUrl.searchParams.append(key, query[key]);
  return parsedUrl.toString();
}

function parseDate(value) {
  const time = new Date(value).getTime();
  return isNaN(time) ? null : time / 1000;
}

function getURLSearchParam(searchParams, key) {
  let all = searchParams._entries[key];
  if (all == null) return null;
  if (!all.constructor == Array) return null;
  if (all.length == 0) return null;
  return all[0];
}

const testExports = {
  enable,
  disable,
  getHome,
  isContentDetailsUrl,
  getContentDetails,
  isChannelUrl,
  getChannel,
  getChannelContents,
  isPlaylistUrl,
  getPlaylist,
  searchSuggestions,
  getSearchCapabilities,
  search,
  searchChannels,
  searchPlaylists,
  getComments,
  getSubComments,
  JellyfinContentPager,
  JellyfinSearchContentPager,
  authHeaders,
  toUrl,
  itemApiUrl,
  itemWebUrl,
  extractItemId,
  simpleJsonGet,
  simpleGet,
  batchedJSONRequests,
  batchedRequests,
  isType,
  urlTypeIn,
  getChannelCapabilities,
  getSearchChannelContentsCapabilities,
  searchChannelContents,
  searchChannelVideos,
  getSearchChannelVideoCapabilities,
  getChannelPlaylists,
  getContentChapters,
  getContentRecommendations,
  getUserPlaylists,
  getUserSubscriptions,
  requestAuth,
  externalLinks,
  streamUrl,
  normalizeTranscodeUrl,
  map_push_duplicate,
  onlyUnique,
  toDuration,
  itemThumbnails,
  urlId,
  parseItem,
  extractAuthors,
  formatEntries,
  zip,
  formatItem,
  itemId,
  itemUrl,
  thumbnail,
  banner,
  withQuery,
  parseDate,
  getURLSearchParam,
};

if (typeof module !== "undefined" && module.exports) {
  module.exports = testExports;
}
