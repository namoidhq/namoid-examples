import assert from "node:assert/strict";
const server = process.env.OWNER_TEST_SERVER || "http://localhost:3011";
const origin = process.env.OWNER_TEST_ORIGIN || "http://localhost:3010";
let cookie = "";
async function request(path, body, authenticated = true) {
  const target = new URL(path,origin);
  assert.ok(["localhost","127.0.0.1"].includes(target.hostname));
  const response = await fetch(server+target.pathname+target.search,{
    method: body ? "POST" : "GET", redirect:"manual",
    headers:{...(authenticated&&cookie?{cookie}:{}),...(body?{origin,"content-type":"application/x-www-form-urlencoded"}:{})},
    ...(body?{body:new URLSearchParams(body)}:{}),
  });
  const setCookie=response.headers.getSetCookie().find(value=>value.startsWith("wayfarer_session="));
  if (setCookie) cookie=setCookie.split(";")[0];
  return response;
}
let response=await request("/owner",undefined,false);
assert.match(await response.text(),/Sign in to owner desk/);
response=await request("/api/auth/login",{return_to:"/owner"});
assert.equal(response.status,303);
assert.ok(cookie);
response=await request("/");
let html=await response.text();
const csrf=html.match(/name="csrf" value="([^"]+)"/)?.[1];
assert.ok(csrf);
assert.match(html,/Owner desk/);
const pickup=new Date(Date.now()+86400000).toISOString().slice(0,10);
const dropoff=new Date(Date.now()+4*86400000).toISOString().slice(0,10);
response=await request("/api/verification/start",{csrf,car:"city",pickup,dropoff});
assert.equal(response.status,303);
const launch=response.headers.get("location");
assert.ok(launch);
const id=new URL(launch).searchParams.get("id");
assert.ok(id);
response=await request("/api/demo/finish",{csrf,verification_id:id,decision:"share",consent:"yes"});
assert.equal(response.status,303);
response=await request(response.headers.get("location"));
assert.equal(response.status,303);
response=await request("/owner");
html=await response.text();
assert.match(html,/Aarav Example/);
assert.match(html,/Not verified/);
assert.match(html,/City hatchback/);
assert.match(html,/Completed/);
assert.match(response.headers.get("cache-control")||"",/no-store/);
response=await request("/owner",undefined,false);
assert.doesNotMatch(await response.text(),/Aarav Example/);
response=await request("/api/verification/delete",{csrf});
assert.equal(response.status,303);
response=await request("/owner");
html=await response.text();
assert.doesNotMatch(html,/Aarav Example/);
assert.match(html,/expired or been deleted/);
response=await request("/api/auth/logout",{csrf});
assert.equal(response.status,303);
response=await request("/owner");
assert.match(await response.text(),/Sign in to owner desk/);
console.log("Owner HTTP flow passed: login, request receipt, private licence view, no-store, deletion and logout.");
