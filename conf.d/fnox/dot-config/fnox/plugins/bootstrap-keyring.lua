local cmd = require("fnox.cmd")
local fnox = require("fnox")

local cached_os = nil

local function detect_os()
  if cached_os then
    return cached_os
  end
  local name = cmd.exec({ "uname", "-s" })
  if name == "Darwin" then
    cached_os = "macos"
  elseif name == "Linux" then
    cached_os = "linux"
  else
    error("bootstrap-keyring: unsupported OS: " .. tostring(name))
  end
  return cached_os
end

local function trim_newlines(s)
  return (s:gsub("[\r\n]+$", ""))
end

local function service_name(ctx)
  local opts = ctx.options or {}
  return opts.service or "fnox-bootstrap"
end

local function macos_get(service, ref)
  local res = cmd.run({
    "security", "find-generic-password",
    "-s", service,
    "-a", ref,
    "-w",
  })
  if res.ok then
    return trim_newlines(res.stdout)
  end
  -- security exits 44 for errSecItemNotFound; fnox then applies if_missing
  if res.status == 44 then
    return nil
  end
  if res.status == 36 or res.status == 51
      or (res.stderr and res.stderr:find("User interaction is not allowed", 1, true)) then
    return fnox.auth_error("macOS Keychain is locked; run `security unlock-keychain`")
  end
  error("security find-generic-password failed (exit " .. tostring(res.status) .. "): " .. trim_newlines(res.stderr or ""))
end

local function macos_put(service, key, value)
  cmd.exec({
    "security", "add-generic-password",
    "-U",
    "-s", service,
    "-a", key,
    "-w", value,
  })
  return key
end

local function macos_test()
  cmd.exec({ "security", "default-keychain" })
end

local function linux_key_desc(service, ref)
  return service .. ":" .. ref
end

local function linux_get(service, ref)
  local desc = linux_key_desc(service, ref)
  local search = cmd.run({ "keyctl", "search", "@u", "user", desc })
  if not search.ok then
    local err = search.stderr or ""
    if err:find("Required key not available", 1, true) then
      return nil
    end
    if err:find("Key has expired", 1, true) or err:find("Key has been revoked", 1, true) then
      return fnox.auth_error("Linux keyring entry '" .. desc .. "' expired or revoked; re-seed over SSH")
    end
    error("keyctl search failed (exit " .. tostring(search.status) .. "): " .. trim_newlines(err))
  end

  local key_id = search.stdout:gsub("%s+", "")
  if key_id == "" then
    return nil
  end
  return cmd.exec({ "keyctl", "pipe", key_id })
end

local function linux_put(ctx, service, key, value)
  local desc = linux_key_desc(service, key)
  -- padd reads the secret from stdin, so it never appears in argv
  local key_id = cmd.exec({ "keyctl", "padd", "user", desc, "@u" }, { stdin = value })

  local opts = ctx.options or {}
  local ttl = opts.ttl and tonumber(opts.ttl)
  if ttl and ttl > 0 then
    cmd.exec({ "keyctl", "timeout", key_id:gsub("%s+", ""), tostring(math.floor(ttl)) })
  end
  return key
end

local function linux_test()
  cmd.exec({ "keyctl", "show", "@u" })
end

return {
  get = function(ctx, ref)
    local service = service_name(ctx)
    if detect_os() == "macos" then
      return macos_get(service, ref)
    end
    return linux_get(service, ref)
  end,

  put = function(ctx, key, value)
    local service = service_name(ctx)
    if detect_os() == "macos" then
      return macos_put(service, key, value)
    end
    return linux_put(ctx, service, key, value)
  end,

  test = function(ctx)
    if detect_os() == "macos" then
      macos_test()
    else
      linux_test()
    end
  end,
}
