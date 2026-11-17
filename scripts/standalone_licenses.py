import importlib.metadata
from pathlib import Path
import sys
import sysconfig
parts=[Path(sysconfig.get_path("stdlib"),"LICENSE.txt").read_text(),"JobPilot-Agent: MIT (see repository LICENSE)","Python: PSF License https://docs.python.org/3/license.html", "SQLite: Public domain https://sqlite.org/copyright.html"]
for distribution in sorted(importlib.metadata.distributions(),key=lambda d:d.metadata['Name'].lower()):
    parts.append(f"\n===== {distribution.metadata['Name']} {distribution.version} =====\n"+str(distribution.metadata.get('License-Expression',distribution.metadata.get('License',''))))
    for file in distribution.files or []:
        if 'dist-info/licenses/' in str(file) or file.name.lower() in ('license','license.txt','copying'):
            try: parts.append(Path(distribution.locate_file(file)).read_text())
            except (OSError,UnicodeError): pass
Path(sys.argv[1]).write_text('\n'.join(parts))
