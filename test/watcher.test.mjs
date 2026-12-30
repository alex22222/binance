import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { buildAttemptJs, buildVerifyJs, parseSignal } from "../watch/watcher.mjs";

test("a SHADOW submission still triggers the existing flow but a repeated signal cannot click the same request", async () => {
  const address = "0x" + "1".repeat(40);
  const signal = parseSignal({
    msg_type: "text",
    body: { content: JSON.stringify({ text: `[Agentic Stock Bot] BUY SUBMITTED SHADOW\nNVDA ${address}\n订单: shadow-1` }) }
  });
  assert.equal(signal.order, "shadow-1");
  const storage = new Map();
  let clicks = 0;
  const attempt = (approvalId) => {
    const panel = {
      dataset: { approvalId },
      querySelector(selector) {
        if (selector === ".approval-title") return { textContent: "BUY · NVDA" };
        if (selector === ".approval-head .contract") return { textContent: address };
        return null;
      }
    };
    const button = { closest: () => panel, textContent: "确认买入", click: () => { clicks += 1; } };
    return runInNewContext(buildAttemptJs(signal, true, false), {
      document: { querySelectorAll: () => [button] },
      sessionStorage: { getItem: (key) => storage.get(key), setItem: (key, value) => storage.set(key, value) }
    });
  };
  assert.equal((await attempt("first")).status, "clicked");
  assert.equal((await attempt("first")).status, "duplicate");
  assert.equal(clicks, 1);
  assert.equal((await attempt("second")).status, "clicked");
  assert.equal(clicks, 2);
});

test("a disabled button or missing approval is never a decision receipt", () => {
  const verify = (message, status, approvalId = "original") => runInNewContext(buildVerifyJs("original"), {
    document: { querySelector: () => approvalId && {
      dataset: { status, approvalId },
      querySelector: () => ({ textContent: message, disabled: true })
    } }
  });
  assert.equal(verify("正在记录本次决定…", "PENDING_CONFIRMATION").status, "unverified");
  assert.equal(verify("", null, null).status, "unverified");
  assert.equal(verify("决策未记录", "PENDING_CONFIRMATION").status, "submit-error");
  assert.equal(verify("已提交", "APPROVED_PENDING_REVALIDATION", "other").status, "unverified");
  assert.equal(verify("已提交", "REJECTED").status, "unverified");
  assert.equal(verify("已提交", "APPROVED_PENDING_REVALIDATION").status, "verified");
});
