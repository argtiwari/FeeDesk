import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";

function read(file) {
  const data = readFileSync("out/" + file);
  assert(data.length, "Empty export file " + file);
  return data;
}

const homepage = read("index.html").toString();
const url = "https://myfeedesk.pages.dev/";
assert(homepage.includes('<link rel="canonical" href="' + url + '"'));
assert(
  homepage.includes(
    'property="og:image" content="' + url + 'brand/social.png"',
  ),
);
assert.doesNotMatch(homepage, /noindex/);
assert.match(homepage, /href="\/demo\/"/);
assert(
  read("robots.txt")
    .toString()
    .includes("Sitemap: " + url + "sitemap.xml"),
);
const sitemap = read("sitemap.xml").toString();
assert(sitemap.includes("<loc>" + url + "</loc>"));
assert.doesNotMatch(sitemap, /\/demo\//);
assert.doesNotMatch(
  sitemap,
  /\/(login|app|register|forgot-password|reset-password)\//,
);
for (const path of ["reset-password", "forgot-password"])
  assert.match(read(path + "/index.html").toString(), /noindex/);
assert.match(read("register/index.html").toString(), /noindex/);
const shell = read("app/index.html").toString();
assert.match(shell, /Checking access/);
assert.doesNotMatch(
  shell,
  /Demo Mode|The Hunt Football Academy|₹|Account menu/,
);
assert.match(read("login/index.html").toString(), /From registers to/);
read("404.html");
const routes = [
  "students",
  "classes",
  "collect",
  "pending",
  "reports",
  "settings",
  "profile",
];
for (const path of [
  "demo",
  "login",
  "app",
  ...routes,
  ...routes.map((name) => "demo/" + name),
]) {
  const html = read(path + "/index.html").toString();
  assert.match(html, /<meta name="robots" content="noindex, nofollow"/, path);
  if (routes.includes(path))
    assert(html.includes('href="/demo/' + path + '/"'), path);
}
for (const file of [
  "symbol.svg",
  "wordmark-light.svg",
  "wordmark-dark.svg",
  "icon-180.png",
  "icon-192.png",
  "icon-512.png",
  "social.png",
  "paper.svg",
])
  read("brand/" + file);
for (const screen of ["dashboard", "pending", "collect"]) {
  read("previews/" + screen + ".webp");
  read("previews/" + screen + "-phone.webp");
}
console.log(
  "Verified homepage, login and app shells, 8 noindex demo routes, 7 bookmark redirects, 404, metadata and brand and preview assets.",
);

for (const path of readdirSync("out", { recursive: true, encoding: "utf8" })) {
  assert.doesNotMatch(path, /(^|[\\/])prototype([\\/]|$)/, path);
  if (/\.(html|txt|js|css|json)$/.test(path)) {
    assert.doesNotMatch(
      readFileSync("out/" + path, "utf8"),
      /\/prototype\/(students|classes|fees|collect|pending|receipts)|fm-sticky-review|Possible duplicate payment|RCP-2026-0028|office@huntacademy\.example|sm-a4-photo-box|proto-stu-/,
      "Prototype leaked into " + path,
    );
  }
}
