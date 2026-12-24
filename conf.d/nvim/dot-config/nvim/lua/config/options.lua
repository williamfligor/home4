local opt = vim.opt

-- OSC 52 writes through the terminal, so clipboard works over ssh without a local
-- provider; paste returns empty rather than stalling on an unanswered query.
local clipboard = "unnamedplus"
if not (vim.env.WAYLAND_DISPLAY or vim.env.DISPLAY) then
  local osc52 = require("vim.ui.clipboard.osc52")
  vim.g.clipboard = {
    name = "osc52",
    copy = { ["+"] = osc52.copy("+"), ["*"] = osc52.copy("*") },
    paste = {
      ["+"] = function()
        return {}
      end,
      ["*"] = function()
        return {}
      end,
    },
  }
  clipboard = "unnamed"
end

local groups = {
  behaviour = {
    mouse = "a",
    clipboard = clipboard,
    completeopt = { "menuone", "noselect", "noinsert" },
    modeline = true,
    modelines = 15,
  },
  ui = {
    number = true,
    relativenumber = true,
    cursorline = true,
    showcmd = true,
    showmode = false, -- lualine shows the mode
    ruler = true,
    laststatus = 2,
    visualbell = true,
    termguicolors = true,
    background = "light",
    signcolumn = "yes",
    scrolloff = 8,
    sidescrolloff = 8,
  },
  search = {
    incsearch = true,
    hlsearch = true,
    showmatch = true,
    ignorecase = true,
    smartcase = true,
  },
  indentation = {
    tabstop = 4,
    shiftwidth = 4,
    softtabstop = 4,
    expandtab = true,
    smartindent = true,
  },
  persistence = {
    undofile = true,
    backup = true,
    writebackup = true,
    swapfile = true,
  },
  wildmenu = {
    wildmode = { "longest:full", "full" },
    wildmenu = true,
  },
  splits = {
    splitbelow = true,
    splitright = true,
  },
  wrapping = {
    wrap = false,
    linebreak = true,
  },
  performance = {
    updatetime = 250,
    timeoutlen = 300,
    ttimeoutlen = 10,
  },
}

local appended = {
  shortmess = "c",
  belloff = "ctrlg",
  cinoptions = "l1",
}

local storage = {
  undodir = "~/.vim/nundo",
  backupdir = "~/.vim/nbackup",
  directory = "~/.vim/nswap",
  shadafile = "~/.vim/nshada",
}

-- No plugin uses Neovim's Python remote host; disable it instead of probing for a venv
local globals = {
  vim_markdown_folding_disabled = 1,
  loaded_python3_provider = 0,
}

for _, group in pairs(groups) do
  for name, value in pairs(group) do
    opt[name] = value
  end
end

for name, value in pairs(appended) do
  opt[name]:append(value)
end

for name, path in pairs(storage) do
  opt[name] = vim.fn.expand(path)
end

for _, path in ipairs({ storage.undodir, storage.backupdir, storage.directory }) do
  local dir = vim.fn.expand(path)
  if vim.fn.isdirectory(dir) == 0 then
    vim.fn.mkdir(dir, "p")
  end
end

for name, value in pairs(globals) do
  vim.g[name] = value
end
