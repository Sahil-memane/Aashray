.PHONY: build deploy test-unit test-int local-up local-down

build:
	sam build --use-container

deploy:
	sam build --use-container && sam deploy

test-unit:
	PYTHONPATH=backend/layers/common pytest tests/unit

test-int:
	AWS_ENDPOINT_URL=http://localhost:4566 PYTHONPATH=backend/layers/common pytest tests/integration

local-up:
	docker compose up -d

local-down:
	docker compose down
