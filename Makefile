.PHONY: check install typecheck test coverage live e2e package screenshots

# Everything that doesn't call real Claude. CI runs this.
check: install typecheck test coverage

install:
	bun install --frozen-lockfile

typecheck:
	bunx tsc -p tsconfig.json

# The whole run gets 5 minutes (it takes about 15 s), so a hang, even after the last
# test (an open handle), fails fast with a clear exit instead of blocking CI.
TEST_LIMIT := $(shell command -v timeout >/dev/null 2>&1 && echo "timeout --kill-after=10 300")

test:
	$(TEST_LIMIT) bun test --coverage --coverage-reporter=text --coverage-reporter=lcov

# Line-coverage floor (80%) for server/src and extension/lib (SPEC #35).
coverage:
	bun scripts/coverage-floor.ts coverage/lcov.info

# Real Claude on Owner's plan: at most 20 checks per run. Never in CI.
live: install
	@if [ -n "$$CI" ]; then echo "make live never runs in CI (real Claude)."; exit 1; fi
	@if ls tests/live/*.test.ts >/dev/null 2>&1; then \
		bun test --path-ignore-patterns='node_modules/**' tests/live; \
	else \
		echo "No live tests yet (tests/live/)."; \
	fi

# Extension end-to-end tests in Playwright's Chromium (not branded Chrome, which
# ignores --load-extension). CI installs Chromium's system libraries too.
e2e: install
	bunx playwright install $${CI:+--with-deps} chromium
	bun test --path-ignore-patterns='node_modules/**' --timeout 30000 tests/e2e

# dist/fact-check-extension.zip and its .sha256 (SPEC #39). Unzip, then "Load unpacked".
package:
	bun scripts/package-extension.ts

# README screenshots in docs/images/ (mock server + real extension; not run in CI).
screenshots: install
	bunx playwright install chromium
	bun scripts/screenshots.ts
