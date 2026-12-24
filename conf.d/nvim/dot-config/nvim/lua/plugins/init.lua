local which_key_groups = {
  { "b", "buffer" },
  { "f", "file" },
  { "g", "git" },
  { "p", "project" },
  { "w", "window" },
  { "t", "toggle" },
  { "e", "location" },
  { "q", "quit" },
  { "r", "review" },
  { "s", "search" },
  { "d", "docstring" },
  { "m", "doxygen" },
}

local which_key_entries = {}
for _, group in ipairs(which_key_groups) do
  which_key_entries[#which_key_entries + 1] = { "<leader>" .. group[1], group = group[2] }
end

local fzf_pickers = {
  { "?", "keymaps", "Key maps" },
  { "bb", "buffers", "Buffers" },
  { "ff", "files", "Find files" },
  { "pf", "git_files", "Git files" },
  { "fr", "oldfiles", "Recent files" },
  { "gs", "git_status", "Git modified files" },
}

-- Search the register with ripgrep, minus the word-boundary markers rg rejects.
local function rg_from_search_register()
  local search = vim.fn.getreg("/"):gsub("^\\<", ""):gsub("\\>$", "")
  if search ~= "" then
    require("fzf-lua").live_grep({ search = search })
  end
end

local fzf_keys = {}
for _, picker in ipairs(fzf_pickers) do
  local provider = picker[2]
  fzf_keys[#fzf_keys + 1] = {
    "<leader>" .. picker[1],
    function()
      require("fzf-lua")[provider]()
    end,
    desc = picker[3],
  }
end
fzf_keys[#fzf_keys + 1] = { "<leader>s*", rg_from_search_register, desc = "Rg from search register" }
fzf_keys[#fzf_keys + 1] = {
  "<leader>sp",
  function()
    require("fzf-lua").live_grep()
  end,
  desc = "Ripgrep search",
}

-- Staging and resets happen in lazygit or the CLI; only hunk navigation and preview are bound
local hunk_actions = {
  { "]c", "nav_hunk", "Next git hunk", "next" },
  { "[c", "nav_hunk", "Previous git hunk", "prev" },
  { "<leader>gp", "preview_hunk", "Preview git hunk" },
}

local function gitsigns_on_attach(bufnr)
  local gs = package.loaded.gitsigns
  for _, action in ipairs(hunk_actions) do
    local lhs, method, desc, arg = action[1], action[2], action[3], action[4]
    local rhs = arg and function()
      gs[method](arg)
    end or gs[method]
    vim.keymap.set("n", lhs, rhs, { buffer = bufnr, desc = desc })
  end
end

-- Enable servers only when their executable exists; custom entries also carry command and filetypes
local lsp_servers = {
  { name = "clangd", binary = "clangd" },
  {
    name = "bitbake_language_server",
    binary = "bitbake-language-server",
    config = {
      cmd = { "bitbake-language-server" },
      filetypes = { "bitbake" },
      root_markers = { ".git" },
    },
  },
  {
    name = "tclsp",
    binary = "tclint",
    config = { cmd = { "tclint", "--lsp" }, filetypes = { "tcl" }, root_markers = { ".git" } },
  },
}

local function enable_servers()
  for _, server in ipairs(lsp_servers) do
    if vim.fn.executable(server.binary) == 1 then
      if server.config then
        vim.lsp.config[server.name] = server.config
      end
      vim.lsp.enable(server.name)
    end
  end
end

return {
  {
    "maxmx03/solarized.nvim",
    lazy = false,
    priority = 1000,
    config = function()
      require("solarized").setup({
        theme = "neo",
      })
      vim.cmd.colorscheme("solarized")
    end,
  },

  {
    "nvim-lualine/lualine.nvim",
    dependencies = { "nvim-tree/nvim-web-devicons" },
    event = "VeryLazy",
    opts = {
      options = {
        theme = "solarized_light",
        section_separators = { left = "", right = "" },
        component_separators = { left = "", right = "" },
      },
    },
  },

  {
    "folke/which-key.nvim",
    event = "VeryLazy",
    opts = {
      plugins = { spelling = { enabled = true } },
    },
    config = function(_, opts)
      local wk = require("which-key")
      wk.setup(opts)
      wk.add(which_key_entries)
    end,
  },

  -- fzf-lua uses the fzf binary mise installs (repo-root mise.toml); no second copy or build step
  {
    "ibhagwan/fzf-lua",
    lazy = false,
    keys = fzf_keys,
  },

  {
    "lewis6991/gitsigns.nvim",
    event = "BufReadPre",
    opts = {
      signs = {
        add = { text = "│" },
        change = { text = "│" },
        delete = { text = "_" },
        topdelete = { text = "‾" },
        changedelete = { text = "~" },
      },
      on_attach = gitsigns_on_attach,
    },
  },

  {
    "mbbill/undotree",
    cmd = "UndotreeToggle",
    keys = {
      { "<leader>u", "<cmd>UndotreeToggle<cr>", desc = "Toggle undo tree" },
    },
  },

  {
    "lukas-reineke/indent-blankline.nvim",
    event = { "BufReadPost", "BufNewFile" },
    main = "ibl",
    opts = {
      indent = { char = "│" },
      scope = { enabled = true },
    },
  },

  {
    "neovim/nvim-lspconfig",
    event = { "BufReadPre", "BufNewFile" },
    config = enable_servers,
  },

  {
    "saghen/blink.cmp",
    version = "1.*",
    event = "InsertEnter",
    opts = {
      keymap = {
        preset = "enter",
        ["<Tab>"] = { "select_next", "fallback" },
        ["<S-Tab>"] = { "select_prev", "fallback" },
      },
      appearance = {
        nerd_font_variant = "Nerd Font Mono",
      },
      completion = {
        menu = {
          border = nil,
        },
        documentation = {
          auto_show = true,
          window = { border = "single" },
        },
      },
      sources = {
        default = { "lsp", "path", "snippets", "buffer" },
      },
      signature = {
        enabled = true,
        window = {
          border = "single",
          scrollbar = true,
        },
      },
      fuzzy = {
        implementation = "rust",
      },
    },
  },

  -- Snacks only themes lazygit and routes edits back to this nvim instance
  {
    "folke/snacks.nvim",
    lazy = false,
    keys = {
      {
        "<leader>gg",
        function()
          require("snacks").lazygit()
        end,
        desc = "Lazygit",
      },
    },
    opts = {
      lazygit = {},
    },
  },

  -- Both plugins default to dark-theme colors; the tints below are solarized
  -- accents laid over base3 (config/options.lua). codediff reads DiffAdd/DiffDelete
  -- and solarized supplies bare foregrounds (DiffDelete reversed), falling back to
  -- dark blocks; review.nvim ships near-black comment backgrounds.
  {
    "georgeguimaraes/review.nvim",
    version = "*",
    dependencies = {
      {
        "esmuellert/codediff.nvim", -- fetches its diff library with curl on first use
        opts = {
          diff = { layout = "inline" },
          highlights = {
            line_insert = "#d3e5d4", -- cyan at 20%
            line_delete = "#f7d3c3", -- red at 18%
            line_move = "#f1e5bf", -- yellow at 16%, drawn only with compute_moves
          },
        },
      },
      "MunifTanjim/nui.nvim",
    },
    event = "VeryLazy",
    keys = {
      { "<leader>rr", "<cmd>Review<cr>", desc = "Review working tree" },
      { "<leader>rc", "<cmd>Review commits<cr>", desc = "Review commits" },
      { "<leader>rb", "<cmd>Review branch<cr>", desc = "Review branch" },
      { "<leader>rn", ":Review note<cr>", mode = { "n", "v" }, desc = "Review: note" },
      { "<leader>re", "<cmd>Review edit<cr>", desc = "Review: edit comment" },
      { "<leader>rd", "<cmd>Review delete<cr>", desc = "Review: delete comment" },
      { "<leader>rx", "<cmd>Review export<cr>", desc = "Review: export" },
    },
    config = function(_, opts)
      require("review").setup(opts)
      for group, bg in pairs({
        ReviewNoteLine = "#dfe7e1",
        ReviewSuggestionLine = "#dfead8",
        ReviewIssueLine = "#f4d7be",
        ReviewPraiseLine = "#ece6df",
      }) do
        vim.api.nvim_set_hl(0, group, { bg = bg })
      end
    end,
    opts = {
      keymaps = { send_sidekick = false },
      export = {
        -- Clipboard goes out by OSC 52 (config/options.lua); the file is the durable copy
        on_export = function(markdown)
          local dir = vim.fs.joinpath(vim.fn.stdpath("data"), "review")
          vim.fn.mkdir(dir, "p")
          local path = vim.fs.joinpath(dir, "last-export.md")
          vim.fn.writefile(vim.split(markdown, "\n"), path)
          vim.notify(path, vim.log.levels.INFO, { title = "Review written to" })
        end,
      },
    },
  },
}
