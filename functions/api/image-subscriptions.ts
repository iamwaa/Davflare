import { storageContext } from "../_storage";
import { isSessionOrKeyAuthorized, jsonResponse, textResponse } from "./_apikey";
import { IMAGE_PREFIX, isImageId, publicImageUrl } from "../_images";
import { loadFeatureFlags } from "../_flags";
import { normalizeSitesHost } from "../_sites";

interface Env {
  BUCKET: R2Bucket;
  WEBDAV_USERNAME: string;
  WEBDAV_PASSWORD: string;
  SITES_HOST?: string;
}

const PREFIX = "_$flaredrive$/image-subscriptions/";
const isToken = (value: string) => /^[a-f0-9]{32}$/.test(value);

export const onRequestGet: PagesFunction<Env> = async (context) => {
  context = storageContext(context);
  const token = new URL(context.request.url).searchParams.get("token") || "";
  if (!isToken(token)) return textResponse("Not Found", 404);
  const object = await context.env.BUCKET.get(`${PREFIX}${token}.json`);
  if (!object) return textResponse("Not Found", 404);
  return new Response(object.body, {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "public, max-age=300",
      "Access-Control-Allow-Origin": "*",
    },
  });
};

export const onRequestPost: PagesFunction<Env> = async (context) => {
  context = storageContext(context);
  const { request, env } = context;
  if (!(await isSessionOrKeyAuthorized(request, env.BUCKET, env.WEBDAV_USERNAME, env.WEBDAV_PASSWORD))) {
    return textResponse("Unauthorized", 401);
  }
  if (!(await loadFeatureFlags(env.BUCKET)).imageHost) return textResponse("Not Found", 404);
  let body: { token?: unknown; name?: unknown; description?: unknown; imageIds?: unknown };
  try { body = await request.json(); } catch { return textResponse("Invalid JSON", 400); }
  const token = typeof body.token === "string" ? body.token : "";
  const name = typeof body.name === "string" ? body.name.trim().slice(0, 120) : "";
  const description = typeof body.description === "string" ? body.description.trim().slice(0, 500) : "";
  if (!isToken(token) || !name || !Array.isArray(body.imageIds) || body.imageIds.length < 1 || body.imageIds.length > 500 || !body.imageIds.every((id) => typeof id === "string" && isImageId(id))) {
    return textResponse("Invalid subscription data", 400);
  }
  const ids = [...new Set(body.imageIds as string[])];
  const sitesHost = normalizeSitesHost(env.SITES_HOST);
  if (!sitesHost) return textResponse("SITES_HOST is not configured", 400);
  const icons = [];
  for (const id of ids) {
    const image = await env.BUCKET.head(`${IMAGE_PREFIX}${id}`);
    if (!image) return textResponse(`Image not found: ${id}`, 404);
    icons.push({ name: image.customMetadata?.name || id, url: publicImageUrl(sitesHost, id) });
  }
  const json = JSON.stringify({ name, description, icons }, null, 2);
  await env.BUCKET.put(`${PREFIX}${token}.json`, json, {
    httpMetadata: { contentType: "application/json; charset=utf-8", cacheControl: "public, max-age=300" },
  });
  const origin = new URL(request.url).origin;
  return jsonResponse({ url: `${origin}/api/image-subscriptions?token=${token}` });
};
