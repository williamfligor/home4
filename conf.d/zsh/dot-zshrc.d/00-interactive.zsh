# Interactive-only exports; non-interactive shells only get ~/.zshenv.
export CLICOLOR=1

# GNU grep reads GREP_COLORS; GREP_COLOR is deprecated and ignored. Stock
# filename/line colours, bold green matches (mt for the match, ms when the whole
# line is the selection).
export GREP_COLORS='mt=01;32:ms=01;32:sl=:cx=:fn=35:ln=32:bn=32:se=36'

# zle: how long ESC waits for the rest of a sequence, in hundredths of a second.
export KEYTIMEOUT=1

# zsh-you-should-use draws its hint underneath the command line.
export YSU_MESSAGE_POSITION="after"
