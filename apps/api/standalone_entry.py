import sys

if __name__ == "__main__":
    try:
        if sys.argv[1:2] == ["--runtime-info"]:
            import json, sqlite3, platform
            print(json.dumps({"python":platform.python_version(),"sqlite":sqlite3.sqlite_version,"architecture":platform.machine()}))
        elif sys.argv[1:2] == ["--migrate"]:
            from app.standalone.migrate import main
            del sys.argv[1]
            main()
        else:
            from app.standalone.entry import main
            main()
    except Exception:
        print("standalone_operation_failed", file=sys.stderr)
        raise SystemExit(1) from None
