// Test-only key: obviously fake, never a real secret.
export const TEST_KEY = "test-access-key-0123456789abcdef-not-real";
export const auth = (key = TEST_KEY) => ({ Authorization: `Bearer ${key}` });
