// "Search this page on Hacker News": building the search URL and the data consent
// check.
//
// The popup's scripts are plain scripts loaded in order by popup.html, and share one
// global scope. Only popup.js, loaded last, runs code when it loads. The other files
// only define functions, constants and state, and may register event listeners.

let hnSearchEnabled = true; // the "Show Search this page on Hacker News command" setting
// Whether the user has let the extension send page URLs: "granted", "needed", or
// "unsupported" in Firefox versions without built-in data consent
let hnConsent = "unsupported";

// Query parameters that never identify a page: tracking tags, and YouTube's time,
// playlist and playlist position. Parameters starting with "utm_" are removed too.
const UNIDENTIFYING_PARAMS = new Set([
  "fbclid", "gclid", "dclid", "msclkid", "mc_cid", "mc_eid", "igshid",
  "_hsenc", "_hsmi", "ref", "source", "t", "list", "index"
]);

// Returns the Algolia Hacker News search for stories submitted with this URL, or null
// for pages that aren't http or https (such as about: and moz-extension: pages).
//
// Algolia only returns stories whose URL contains every word of the query, and ignores
// punctuation. So anything in the query that the submitted URL might not have makes the
// story disappear from the results. The scheme, a leading "www.", the fragment and
// parameters that don't identify the page are removed. On youtube.com/watch pages only
// the video id ("v") is kept. Other parameters are kept, because they may be what
// identifies the page, such as "?id=" on Google Play app pages.
function discussionSearchUrl(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;

  const host = parsed.host.replace(/^www\./i, "");
  const isYouTubeWatch = host.toLowerCase() === "youtube.com" && parsed.pathname === "/watch";

  const kept = new URLSearchParams();
  for (const [key, value] of parsed.searchParams) {
    const lower = key.toLowerCase();
    const remove = isYouTubeWatch
      ? key !== "v"
      : lower.startsWith("utm_") || UNIDENTIFYING_PARAMS.has(lower);
    if (!remove) kept.append(key, value);
  }

  const params = kept.toString();
  const cleaned = host + parsed.pathname + (params ? `?${params}` : "");

  return "https://hn.algolia.com/?query=" + encodeURIComponent(cleaned) +
    "&type=story&dateRange=all&restrictSearchableAttributes=url";
}

// Running "Search this page on Hacker News" sends the page's URL to hn.algolia.com.
// Firefox counts page URLs as browsing activity, so the manifest lists
// "browsingActivity" as optional data, and the user is asked for consent the first time
// they run the command. They can withdraw it later in about:addons.
const BROWSING_ACTIVITY = { data_collection: ["browsingActivity"] };

async function getDataConsent() {
  try {
    return (await browser.permissions.contains(BROWSING_ACTIVITY)) ? "granted" : "needed";
  } catch {
    return "unsupported"; // this Firefox doesn't know data_collection
  }
}

// Consent can change while the popup is open, for example from another popup's prompt
browser.permissions.onAdded.addListener(p => {
  if (p.data_collection?.includes("browsingActivity")) hnConsent = "granted";
});
browser.permissions.onRemoved.addListener(p => {
  if (p.data_collection?.includes("browsingActivity")) hnConsent = "needed";
});

// Why "Search this page on Hacker News" can't run on `tab`, or null when it can. Only
// http and https pages can be searched for.
function hnSearchUnavailable(tab) {
  return tab && discussionSearchUrl(tab.url) !== null ? null : "Only works on web pages";
}

// Opens the discussion search for `tab` in a new active tab right after it. The new tab's
// opener is `tab`, so closing the search goes back to the page.
//
// Without consent, it asks Firefox for it first. Firefox only shows the prompt when it is
// asked during the user's key press or click, so nothing may be awaited before the
// request, and this function isn't async. Firefox can close the popup while the prompt
// is showing, which would stop this script, so the background script is given the search
// and opens it once consent is given.
function openDiscussionSearch(tab) {
  const url = tab && discussionSearchUrl(tab.url);
  if (!url) return;

  const props = { url, index: tab.index + 1, active: true, openerTabId: tab.id };
  if (hnConsent !== "needed") return browser.tabs.create(props);

  browser.runtime.sendMessage({ type: "openAfterConsent", props });
  return browser.permissions.request(BROWSING_ACTIVITY).then(
    granted => { if (!granted) return browser.runtime.sendMessage({ type: "cancelOpenAfterConsent" }); },
    e => {
      console.error("Consent request failed", e);
      return browser.runtime.sendMessage({ type: "cancelOpenAfterConsent" });
    }
  );
}
