"""
Python 플러그인 템플릿

사용법:
  1. 이 폴더를 복사하여 plugins/ 아래에 새 이름으로 만드세요
     예: plugins/my-data-fetcher/
  2. plugin.json의 name, description, parameterSchema를 수정하세요
  3. main.py에 실제 로직을 구현하세요
  4. 서버를 재시작하면 자동으로 플러그인이 로드됩니다

필요한 패키지가 있으면 서버에 미리 설치하세요:
  pip install requests pandas openpyxl 등
"""

from job_scheduler.plugin import JobPlugin


def main():
    plugin = JobPlugin()

    # 1. 파라미터와 이전 단계 입력 데이터 읽기
    params, input_data = plugin.read_input()

    url = params.get("url", "")
    output_path = params.get("output_path")

    plugin.log_info(f"작업 시작: {url}")
    plugin.report_progress(10, "파라미터 확인 완료")

    # ================================================
    # 여기에 실제 작업 로직을 구현하세요
    # ================================================

    # 예시: HTTP 요청
    try:
        import requests
        plugin.report_progress(30, "데이터 요청 중...")
        response = requests.get(url, timeout=30)
        response.raise_for_status()
        data = response.text
        plugin.log_info(f"응답 수신: {len(data)} bytes")
    except ImportError:
        plugin.log_warn("requests 미설치 — 더미 데이터 사용")
        data = f"더미 데이터 (URL: {url})"
    except Exception as e:
        plugin.emit_error(f"요청 실패: {e}")
        return

    plugin.report_progress(70, "데이터 처리 중...")

    # 예시: 워크플로우에서 이전 단계 데이터 사용
    if input_data:
        prev_rows = input_data.get("data", {}).get("rows", [])
        plugin.log_info(f"이전 단계에서 {len(prev_rows)}개 행 수신")

    # 예시: 파일로 저장
    if output_path:
        with open(output_path, "w", encoding="utf-8") as f:
            f.write(data)
        plugin.report_progress(90, "파일 저장 완료")
        plugin.emit_result(
            file_path=output_path,
            metadata={"sizeBytes": len(data), "mimeType": "text/plain"}
        )
    else:
        # JSON 데이터로 반환 (다음 워크플로우 단계에서 사용 가능)
        plugin.report_progress(90, "결과 정리 중...")
        plugin.emit_result(
            data={"content": data[:10000], "url": url, "size": len(data)},
            metadata={"sizeBytes": len(data)}
        )

    plugin.log_info("작업 완료!")


if __name__ == "__main__":
    main()
