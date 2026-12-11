package onboard

import "cadora/internal/engine"

// EngineExamples are the custom engines settings offers as one-click examples (web/src/pages/settings.tsx
// keeps the same list; a test holds them together). Each was run through the custom engine on a fresh task
// worktree (gemini 0.73.0, qwen 0.29.9, aider 0.86.2); TestEngineExamplesLive repeats that run.
//
//   - The brief also arrives on stdin, and gemini and qwen append stdin to the prompt: `< /dev/null` keeps it
//     from being sent twice.
//   - gemini refuses to run headless in a folder it has not been told to trust (exit 55), and every task
//     worktree is new, hence --skip-trust.
//   - qwen's -p is deprecated; the positional prompt runs once and exits.
//   - aider exits 0 even when the API call fails or the quota is used up, so a quota text would never match
//     and none is given. It leaves no files of its own in the repository: history goes to /dev/null, its tag
//     cache is removed and .gitignore is left alone.
//
// Keys and models stay in each tool's own environment on the space (GEMINI_API_KEY, OPENAI_API_KEY,
// AIDER_MODEL…), never in the command.
var EngineExamples = []engine.CustomDef{
	{Key: "gemini", Command: "gemini --yolo --skip-trust -p {prompt} < /dev/null", QuotaText: "quota|rate limit|resource exhausted|429"},
	{Key: "qwen", Command: "qwen --yolo {prompt} < /dev/null", QuotaText: "quota|rate limit|429"},
	{Key: "aider", Command: "aider --yes-always --no-auto-commits --no-gitignore --chat-history-file /dev/null --input-history-file /dev/null --message-file {prompt_file}; s=$?; rm -rf .aider.tags.cache.v4; exit $s"},
}
