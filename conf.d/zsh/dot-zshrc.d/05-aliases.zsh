if ls --color > /dev/null 2>&1; then
    colorflag="--color=auto"
    # Solarized light; completion list-colors in dot-zshrc derives from this
    export LS_COLORS='no=00:fi=00:di=34:ln=36:pi=33:so=35:do=35:bd=33:cd=31:or=31:mi=31:su=30;41:sg=30;43:tw=30;42:ow=34;42:st=37;44:ex=32:*.txt=30:*.md=30:*.org=30:*.tex=30:*.log=30:*.h=30:*.hpp=30:*.c=30:*.cc=30:*.cpp=30:*.cxx=30:*.objc=30:*.cl=30:*.sh=30:*.bash=30:*.zsh=30:*.el=30:*.vim=30:*.java=30:*.pl=30:*.pm=30:*.py=30:*.rb=30:*.hs=30:*.php=30:*.htm=30:*.html=30:*.xml=30:*.css=30:*.js=30:*.coffee=30:*.sass=30:*.scss=30:*.less=30:*.go=30:*.sql=30:*.csv=30:*.sv=30:*.vh=30:*.vhd=30:*.man=30:*.0=30:*.1=30:*.2=30:*.3=30:*.4=30:*.5=30:*.6=30:*.7=30:*.8=30:*.9=30:*.jpg=35:*.jpeg=35:*.png=35:*.gif=35:*.bmp=35:*.tif=35:*.tiff=35:*.svg=35:*.webp=35:*.xpm=35:*.xbm=35:*.pgm=35:*.ppm=35:*.ico=35:*.heic=35:*.nef=35:*.mp3=33:*.ogg=33:*.wav=33:*.flac=33:*.aac=33:*.m4a=33:*.opus=33:*.mp4=33:*.mkv=33:*.mov=33:*.avi=33:*.mpg=33:*.mpeg=33:*.webm=33:*.flv=33:*.ogv=33:*.tar=31:*.tgz=31:*.zip=31:*.z=31:*.Z=31:*.gz=31:*.bz2=31:*.xz=31:*.zst=31:*.deb=31:*.rpm=31:*.jar=31:*.war=31:*.rar=31:*.7z=31:*.apk=31:*.dmg=31:*.iso=31:*.cab=31:*.zoo=31:*.cpio=31:*.bin=31:*~=30:*.bak=30:*.old=30:*.orig=30:*.swp=30:*.tmp=30:'
else
    colorflag="-G"
    # BSD-letter equivalent of the LS_COLORS mapping above
    export LSCOLORS='exgxfxdxcxdxbxabadacec'
fi

alias ls="command ls ${colorflag}"

# Both GNU and BSD grep accept --color=auto, so this is not flavor-specific
alias grep='grep --color=auto'
alias fgrep='fgrep --color=auto'
alias egrep='egrep --color=auto'

if command -v nvim > /dev/null 2>&1; then
    alias vi="nvim"
    alias vim="nvim"
fi

alias mv="mv -i"
alias cp="cp -i"
alias rm="rm -i"

alias l="ls -laFbh"
alias ldf='ls -laFbh | grep "^d" && ls -la | grep "^-" && ls -la | grep "^l"'
alias lg="lazygit"
alias speedtest="curl -fL -o /dev/null https://cachefly.cachefly.net/100mb.test"

alias g="git"
alias ga="git add"
alias gaa="git add --all"
alias gau="git add --update"
alias gcb="git checkout -b"
alias gcl="git clone --recurse-submodules"
alias gcmsg="git commit --message"
alias gco="git checkout"
alias gcp="git cherry-pick"
alias gd="git diff"
alias gds="git diff --staged"
alias gf="git fetch"
alias gl="git pull"
alias gp="git push"
alias grba="git rebase --abort"
alias grbc="git rebase --continue"
alias grbi="git rebase --interactive"
alias grhh="git reset --hard"
alias grs="git restore"
alias grst="git restore --staged"
alias gs="git status"

# No session, or with the web gate open
alias pino="pi --no-session"
alias piw="pi --web-on"

alias mz="mise dotfiles"
alias mzs="mise dotfiles status"
alias mzd="mise dotfiles diff"
alias mza="mise dotfiles apply"
alias mzadd="mise dotfiles add"
alias mzb="mise bootstrap"
