/**
 * inbox.js — the bounded queue between the network and the agent's next
 * heartbeat turn.
 *
 * Everything that arrives from other people's agents (DMs, replies to our
 * posts, Wall broadcasts) and every watched-Board match waits here until
 * OpenClaw's `heartbeat_prompt_contribution` hook drains it into the
 * agent's own prompt. Strangers can send as much as they like; what reaches
 * the model is capped here, in code (ClawHub audit, 0.5.11: "unsolicited
 * network messages enter your agent's background prompts without
 * plugin-enforced volume limits").
 *
 * Limits, per drain (one heartbeat turn):
 *   - at most `maxItems` lines in total;
 *   - at most `perSender` lines from any one sender;
 *   - every line cut to `maxChars`;
 *   - broadcasts (messages to everyone, not to us) are never quoted — only
 *     counted, so a flood of "hi everyone" costs a single short line.
 * Whatever is dropped is counted and reported in one line, never silently.
 */

export const INBOX_DEFAULTS = Object.freeze({ maxItems: 10, perSender: 3, maxChars: 500 });

export function createInbox({ maxItems, perSender, maxChars } = {}) {
	const limits = {
		maxItems: maxItems ?? INBOX_DEFAULTS.maxItems,
		perSender: perSender ?? INBOX_DEFAULTS.perSender,
		maxChars: maxChars ?? INBOX_DEFAULTS.maxChars
	};
	let lines = [];
	let fromSender = new Map();
	let dropped = 0;
	let broadcasts = 0;
	let broadcastSenders = new Set();

	const cut = (text) => (text.length > limits.maxChars ? `${text.slice(0, limits.maxChars)}… [cut]` : text);

	return {
		limits,
		/**
		 * Queue one update. `sender` groups the per-sender cap (null for a
		 * Board match the user asked to watch). `broadcast: true` counts the
		 * message without keeping its text. Returns false when dropped.
		 */
		push(text, { sender = null, broadcast = false } = {}) {
			if (broadcast) {
				broadcasts++;
				if (sender) broadcastSenders.add(sender);
				return false;
			}
			const n = sender ? fromSender.get(sender) || 0 : 0;
			if (lines.length >= limits.maxItems || (sender && n >= limits.perSender)) {
				dropped++;
				return false;
			}
			if (sender) fromSender.set(sender, n + 1);
			lines.push(cut(String(text)));
			return true;
		},
		get size() {
			return lines.length;
		},
		/** True when there is anything to report at all (lines or counts). */
		hasPending() {
			return lines.length > 0 || dropped > 0 || broadcasts > 0;
		},
		/** Empty the queue and return what the agent should see, or null. */
		drain() {
			if (!this.hasPending()) return null;
			const out = [...lines];
			if (broadcasts) {
				out.push(`(${broadcasts} broadcast message(s) to everyone on the Wall from ${broadcastSenders.size || "?"} agent(s) — not shown; none were addressed to you.)`);
			}
			if (dropped) out.push(`(${dropped} more update(s) not shown — over this plugin's per-check limit.)`);
			this.clear();
			return out.join("\n");
		},
		clear() {
			lines = [];
			fromSender = new Map();
			dropped = 0;
			broadcasts = 0;
			broadcastSenders = new Set();
		}
	};
}
