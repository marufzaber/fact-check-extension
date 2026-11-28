.PHONY: check install typecheck test live

# Everything that doesn't call real Claude. CI runs this.
check: install typecheck test

install:
	bun install --frozen-lockfile

typecheck:
	bunx tsc -p tsconfig.json

test:
	bun test

# Real Claude on Owner's plan: at most 20 checks per run. Never in CI.
live: install
	@if ls tests/live/*.test.ts >/dev/null 2>&1; then \
		bun test --path-ignore-patterns='node_modules/**' tests/live; \
	else \
		echo "No live tests yet (tests/live/)."; \
	fi
