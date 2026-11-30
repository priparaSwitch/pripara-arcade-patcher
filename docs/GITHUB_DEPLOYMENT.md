# 정적 사이트 운영

웹 프로그램 2.0.0 / 게임 V30 기준입니다. 원본 EXE는 사용자 브라우저에서만 처리합니다.

`npm run check`, `npm test`로 자산·무결성·오류 처리를 검사합니다. 원본을 보유한 로컬 PC에서는 `npm run test:exe -- "D:\local-only\Prineo.exe"`로 실제 변환을 검사할 수 있습니다. 원본 EXE나 생성한 EXE는 저장소·CI에 넣지 않습니다.

미리보기는 `npm run preview`이며 기존 포트 18092와 `/pripara-arcade-patcher/` 경로를 유지합니다. `npm run package`는 저장소 소스·차분 배포용 ZIP을 만들며 브라우저의 EXE 결과와 별개입니다.

기존 Pages workflow는 main push 또는 수동 실행 시 검사한 뒤 `web/`만 게시합니다. 원본 업로드 API나 외부 패치 호스팅을 추가하지 않습니다. 현재 입력 방식은 원본 EXE 하나이므로 RAR·WASM·설정 파일을 사이트에 추가하지 않습니다.

업로드 후 실제 공개 커밋·차분 해시·Pages와 릴리즈 파일을 별도로 확인해야 합니다. 로컬 준비·검사만으로 원격 자료와 과거 캐시·포크까지 확인했다고 표시하지 않습니다.
