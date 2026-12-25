import sys
from pathlib import Path

HERE = Path(__file__).parent

for folder in (HERE.parent, HERE / "up_and_down", HERE / "two_d", HERE / "three_d"):
    sys.path.insert(0, str(folder))
