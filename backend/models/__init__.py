"""SQLAlchemy ORM 모델."""
from .user import User
from .audit_log import AuditLog
from .asset import (
    AssetPhysical, AssetVirtual, AssetNetwork, AssetStorage,
    AssetEtc, AssetIdle, AssetDatabase, AssetChangeHistory,
    SHEET_TO_MODEL, MODEL_TO_SHEET,
)
from .circuit import (
    CircuitDedicated, CircuitDMZ, CircuitBranch,
    CircuitSubscription, ExternalContact,
)
from .credential import Credential, AutoCollectResult
from .data_model_meta import DataModelMeta
from .debug_log import (
    DebugLogFile, DebugLogError, DebugLogTable, DebugLogAssignment,
    DebugLogQuery, DebugLogEvent, DebugLogParameter, DebugLogOperation,
    DebugDictionary,
)
# v3.25.0 - AI 분석 + 시스템 설정
from .system_setting import SystemSetting, DEFAULT_SETTINGS
from .advisor import AdvisorFinding, AdvisorFeedback, AdvisorUsageStat
from .query_tuning import QueryTuning  # v3.25.8
from .mdd_namespace_color import MddNamespaceColor  # v3.26.0
from .upload_history import UploadHistory  # v3.26.0_hotfix_026
from .rack import Rack, RackDevice  # v3.26.3_hotfix_040 - 전산실 실장도

__all__ = [
    "User", "AuditLog",
    "AssetPhysical", "AssetVirtual", "AssetNetwork", "AssetStorage",
    "AssetEtc", "AssetIdle", "AssetDatabase", "AssetChangeHistory",
    "SHEET_TO_MODEL", "MODEL_TO_SHEET",
    "CircuitDedicated", "CircuitDMZ", "CircuitBranch",
    "CircuitSubscription", "ExternalContact",
    "Credential", "AutoCollectResult",
    "DataModelMeta",
    "DebugLogFile", "DebugLogError", "DebugLogTable", "DebugLogAssignment",
    "DebugLogQuery", "DebugLogEvent", "DebugLogParameter", "DebugLogOperation",
    "DebugDictionary",
    # v3.25.0
    "SystemSetting", "DEFAULT_SETTINGS",
    "AdvisorFinding", "AdvisorFeedback", "AdvisorUsageStat",
    "UploadHistory",  # v3.26.0_hotfix_026
    "Rack", "RackDevice",  # v3.26.3_hotfix_040
]
