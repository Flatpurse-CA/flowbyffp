import { describe, expect, it } from "vitest";
import { aiCrawler, crawlerSections } from "@/lib/aiCrawlers";

describe("AI crawler counts", () => {
  it("recognises each bot and ignores people", () => {
    expect(aiCrawler("Mozilla/5.0 (compatible; GPTBot/1.2; +https://openai.com/gptbot)")).toBe("GPTBot");
    expect(aiCrawler("Mozilla/5.0 (compatible; OAI-SearchBot/1.0)")).toBe("OAI-SearchBot");
    expect(aiCrawler("Mozilla/5.0 (compatible; ClaudeBot/1.0)")).toBe("ClaudeBot");
    expect(aiCrawler("Mozilla/5.0 (compatible; PerplexityBot/1.0)")).toBe("PerplexityBot");
    expect(aiCrawler("Mozilla/5.0 (iPhone) Safari/604.1")).toBeNull();
    expect(aiCrawler(null)).toBeNull();
  });
  it("adds up days, sorts pages and lists bots with no visits", () => {
    const { counts, sections } = crawlerSections(
      [{ bot: "GPTBot", path: "/", visits: 1 }, { bot: "GPTBot", path: "/pricing", visits: 2 }, { bot: "GPTBot", path: "/pricing", visits: 3 }],
      [{ bot: "GPTBot", path: "/", visits: 4 }],
    );
    expect(counts[0]).toEqual({ bot: "GPTBot", now: 6, last: 4 });
    expect(sections[0]).toEqual({ title: "GPTBot: 2 pages", lines: ["/pricing: 5", "/: 1"] });
    expect(sections[2].lines).toEqual(["No visits this week"]);
  });
});
