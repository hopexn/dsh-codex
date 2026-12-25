"""Extract one bounded skill into a new private staging directory."""
import stat
import sys
import zipfile
from pathlib import Path

archive, destination, limit, count, *github = sys.argv[1:]
with zipfile.ZipFile(archive) as source:
    files = [f for f in source.infolist() if not f.is_dir()
             and not f.filename.startswith('__MACOSX/') and not f.filename.endswith('.DS_Store')]
    if github:
        root = files[0].filename.split('/')[0] + '/'
        prefix = root + (github[0] + '/' if github[0] else '')
    else:
        manifest, = [f.filename for f in files if f.filename.split('/')[-1] == 'SKILL.md']
        prefix = manifest[:-len('SKILL.md')]
    selected = [f for f in files if f.filename.startswith(prefix)]
    if len(selected) > int(count) or sum(f.file_size for f in selected) > int(limit):
        raise ValueError()
    for item in selected:
        path = item.filename[len(prefix):]
        if (len(path) > 512 or '\\' in path or ':' in path or stat.S_ISLNK(item.external_attr >> 16)
                or any(not p or p.startswith('.') for p in path.split('/'))):
            raise ValueError()
        target = Path(destination) / path
        target.parent.mkdir(parents=True, exist_ok=True)
        with target.open('xb') as output:
            output.write(source.read(item))
