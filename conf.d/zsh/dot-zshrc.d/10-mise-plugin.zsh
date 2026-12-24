# Probe mise http: plugin channel symlinks directly so startup never forks mise
mise-plugin() {
	emulate -L zsh -o no_aliases
	local name=${1-}
	local want=${2:-${name}.plugin.zsh}
	local root=${HOME}/.local/share/mise/installs/http-${name}
	local channel file
	for channel in latest rel_latest vlatest; do
		file=${root}/${channel}/${want}
		[[ -f $file && -r $file ]] || continue
		source $file
		return $?
	done
	print -u2 -- "mise-plugin: ${name} (${want}) not found under ${root}"
	return 1
}
