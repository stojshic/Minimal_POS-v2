# -*- mode: python ; coding: utf-8 -*-
# Build on Windows with: pyinstaller run_bundled.spec
# Produces dist/MinimalPOS/MinimalPOS.exe (a folder, not a single file - this is
# an "onedir" build: faster startup and far more reliable with FastAPI/uvicorn's
# dynamic imports than a onefile build. The installer step wraps this whole folder.)

a = Analysis(
    ['run_bundled.py'],
    pathex=[],
    binaries=[],
    datas=[
        ('pos_gui/dist', 'pos_gui/dist'),
        ('waiter_app', 'waiter_app'),
    ],
    hiddenimports=[
        'uvicorn.logging',
        'uvicorn.loops',
        'uvicorn.loops.auto',
        'uvicorn.protocols',
        'uvicorn.protocols.http',
        'uvicorn.protocols.http.auto',
        'uvicorn.protocols.websockets',
        'uvicorn.protocols.websockets.auto',
        'uvicorn.lifespan',
        'uvicorn.lifespan.on',
    ],
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=[],
    noarchive=False,
)
pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name='MinimalPOS',
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=True,
    console=True,
    disable_windowed_traceback=False,
    argv_emulation=False,
)

coll = COLLECT(
    exe,
    a.binaries,
    a.datas,
    strip=False,
    upx=True,
    upx_exclude=[],
    name='MinimalPOS',
)
