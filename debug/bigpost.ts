// DEBUG ONLY: does a large POST over a real socket hang this runner?
const size = Number(process.argv[2]);
const read = process.argv[3] === "read";
const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  async fetch(req) {
    if (read) {
      const t = await req.text();
      return new Response(String(t.length));
    }
    return new Response("not read", { status: 400 });
  },
});
const body = "A".repeat(size);
const t0 = Date.now();
console.log("posting", size, read ? "(server reads body)" : "(server ignores body)");
const res = await fetch(`http://127.0.0.1:${server.port}/`, { method: "POST", body, headers: { "Content-Type": "application/json" } });
console.log("status", res.status, "body", (await res.text()).slice(0, 40), "ms", Date.now() - t0);
server.stop(true);
