-- Leader keys must exist before mappings or groups
vim.g.mapleader = " "
vim.g.maplocalleader = " "

for _, module in ipairs({
  "config.options",
  "config.keymaps",
  "config.autocmds",
  "config.lazy",
}) do
  require(module)
end
