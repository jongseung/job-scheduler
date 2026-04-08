# 사용자 플러그인 디렉토리

이 폴더에 플러그인을 넣으면 서버 시작 시 자동으로 로드됩니다.

## 빠른 시작

### Python 플러그인
```bash
cp -r _templates/python-plugin my-plugin
# plugin.json, main.py 수정 후 서버 재시작
```

### TypeScript 플러그인
```bash
cp -r _templates/ts-plugin my-plugin
# index.ts 수정 → npx tsc index.ts --outDir . --esModuleInterop --skipLibCheck
# 서버 재시작
```

## 자세한 가이드

[📖 플러그인 개발 가이드](../docs/plugin-development-guide.md) 참고
