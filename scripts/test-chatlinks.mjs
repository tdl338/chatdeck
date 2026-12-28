import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import fs from "fs";
import assert from "assert";
const src = fs.readFileSync(new URL("../mods/chatdeck/lib/chat.js", import.meta.url), "utf8");
const grab = (n) => { const i = src.indexOf(n); return src.slice(i, src.indexOf("\n\n", i)); };
const f = new Function(grab("const URL_RE") + "\n" + grab("const escMd") + "; return {keepAngles,plainMd};")();
assert.equal(f.keepAngles("see https://a.com/x, ok"), "see [https://a.com/x](https://a.com/x), ok");
assert.equal(f.keepAngles("`https://c.d` [x](https://e.f) <a>"), "`https://c.d` [x](https://e.f) \\<a>");
assert.ok(f.plainMd("go https://z.io.").includes("](https://z.io)"));
const views = (src.match(/TextView\.markdown\(/g) || []).length;
assert.ok(views >= 3);
assert.equal((src.match(/on_link_click\(openLink\)/g) || []).length, views, "every chat markdown view opens links");
console.log("chat links ok");
assert.equal(f.keepAngles("see https://en.wikipedia.org/wiki/Foo_(bar) now"), "see [https://en.wikipedia.org/wiki/Foo_(bar)](https://en.wikipedia.org/wiki/Foo_(bar)) now", "brackets of its own");
assert.equal(f.keepAngles("(see https://a.com/x)."), "(see [https://a.com/x](https://a.com/x)).", "a bracket around it is not part of it");
assert.ok(f.plainMd("https://w.org/Foo_(bar).").includes("](https://w.org/Foo_(bar))"));
assert.equal(f.keepAngles("[x](https://e.f/a_(b)) https://g.h"), "[x](https://e.f/a_(b)) [https://g.h](https://g.h)");
