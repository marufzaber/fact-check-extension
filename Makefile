.PHONY: check install typecheck test coverage live

# Everything that doesn't call real Claude. CI runs this.
check: install debug

install:
	bun install --frozen-lockfile

typecheck:
	bunx tsc -p tsconfig.json

test:
	bun test --coverage --coverage-reporter=text --coverage-reporter=lcov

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

debug:
	@echo "== tsc"; timeout 120 bunx tsc -p tsconfig.json; echo "tsc exit $$?"
	@for f in $$(ls extension/test/*.test.* server/test/*.test.ts tests/**/*.test.ts 2>/dev/null); do \
		echo "== $$f"; date +%T; timeout 60 bun test --timeout 10000 ./$$f 2>&1 | tail -25; echo "exit $$? for $$f"; \
	done
	@echo "== full"; timeout 120 bun test 2>&1 | tail -30; echo "full exit $$?"
