export const money = (v: number) => v.toLocaleString("vi-VN") + " ₫";
export async function api(
  path: string,
  method = "GET",
  body?: unknown,
  key?: string,
) {
  const token = sessionStorage.getItem("wandora");
  const res = await fetch("/api/" + path, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: "Bearer " + token } : {}),
      ...(key ? { "Idempotency-Key": key } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json();
  if (!res.ok)
    throw new Error(
      data.errors?.map((e: { detail: string }) => e.detail).join(" ") ||
        data.detail,
    );
  return data;
}
