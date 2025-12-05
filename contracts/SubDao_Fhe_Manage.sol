pragma solidity ^0.8.24;

import { FHE, euint32, ebool } from "@fhevm/solidity/lib/FHE.sol";
import { SepoliaConfig } from "@fhevm/solidity/config/ZamaConfig.sol";


contract SubDaoFheManageFHE is SepoliaConfig {
    using FHE for euint32;
    using FHE for ebool;

    address public owner;
    mapping(address => bool) public providers;
    bool public paused;
    uint256 public cooldownSeconds;
    mapping(address => uint256) public lastSubmissionTime;
    mapping(address => uint256) public lastDecryptionRequestTime;

    struct SubDao {
        euint32 encryptedBudget;
        euint32 encryptedSpent;
        ebool encryptedActive;
    }
    mapping(uint256 => mapping(uint256 => SubDao)) public subDaos; // batchId => subDaoId => SubDao

    struct DecryptionContext {
        uint256 batchId;
        bytes32 stateHash;
        bool processed;
    }
    mapping(uint256 => DecryptionContext) public decryptionContexts;

    uint256 public currentBatchId;
    bool public batchOpen;

    event OwnerChanged(address indexed oldOwner, address indexed newOwner);
    event ProviderAdded(address indexed provider);
    event ProviderRemoved(address indexed provider);
    event Paused(address indexed account);
    event Unpaused(address indexed account);
    event CooldownSecondsChanged(uint256 indexed oldCooldown, uint256 indexed newCooldown);
    event BatchOpened(uint256 indexed batchId);
    event BatchClosed(uint256 indexed batchId);
    event SubDaoDataSubmitted(uint256 indexed batchId, uint256 indexed subDaoId);
    event DecryptionRequested(uint256 indexed requestId, uint256 indexed batchId);
    event DecryptionCompleted(uint256 indexed requestId, uint256 indexed batchId, uint256 totalBudget, uint256 totalSpent, uint256 activeSubDaos);

    error NotOwner();
    error NotProvider();
    error PausedState();
    error CooldownActive();
    error BatchNotOpen();
    error InvalidBatch();
    error ReplayAttempt();
    error StateMismatch();
    error NotFHEInitialized();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    modifier onlyProvider() {
        if (!providers[msg.sender]) revert NotProvider();
        _;
    }

    modifier whenNotPaused() {
        if (paused) revert PausedState();
        _;
    }

    modifier checkSubmissionCooldown() {
        if (block.timestamp < lastSubmissionTime[msg.sender] + cooldownSeconds) {
            revert CooldownActive();
        }
        _;
    }

    modifier checkDecryptionCooldown() {
        if (block.timestamp < lastDecryptionRequestTime[msg.sender] + cooldownSeconds) {
            revert CooldownActive();
        }
        _;
    }

    constructor() {
        owner = msg.sender;
        cooldownSeconds = 60; // Default cooldown: 60 seconds
    }

    function changeOwner(address newOwner) external onlyOwner {
        address oldOwner = owner;
        owner = newOwner;
        emit OwnerChanged(oldOwner, newOwner);
    }

    function addProvider(address provider) external onlyOwner {
        providers[provider] = true;
        emit ProviderAdded(provider);
    }

    function removeProvider(address provider) external onlyOwner {
        providers[provider] = false;
        emit ProviderRemoved(provider);
    }

    function setPaused(bool _paused) external onlyOwner {
        if (_paused) {
            paused = true;
            emit Paused(msg.sender);
        } else {
            paused = false;
            emit Unpaused(msg.sender);
        }
    }

    function setCooldownSeconds(uint256 newCooldownSeconds) external onlyOwner {
        uint256 oldCooldown = cooldownSeconds;
        cooldownSeconds = newCooldownSeconds;
        emit CooldownSecondsChanged(oldCooldown, newCooldownSeconds);
    }

    function openBatch() external onlyOwner whenNotPaused {
        currentBatchId++;
        batchOpen = true;
        emit BatchOpened(currentBatchId);
    }

    function closeBatch() external onlyOwner whenNotPaused {
        batchOpen = false;
        emit BatchClosed(currentBatchId);
    }

    function submitSubDaoData(
        uint256 subDaoId,
        euint32 encryptedBudget,
        euint32 encryptedSpent,
        ebool encryptedActive
    ) external onlyProvider whenNotPaused checkSubmissionCooldown {
        if (!batchOpen) revert BatchNotOpen();
        _initIfNeeded(encryptedBudget);
        _initIfNeeded(encryptedSpent);
        _initIfNeeded(encryptedActive);

        subDaos[currentBatchId][subDaoId] = SubDao(encryptedBudget, encryptedSpent, encryptedActive);
        lastSubmissionTime[msg.sender] = block.timestamp;
        emit SubDaoDataSubmitted(currentBatchId, subDaoId);
    }

    function requestBatchSummaryDecryption(uint256 batchId) external whenNotPaused checkDecryptionCooldown {
        if (batchId == 0 || batchId > currentBatchId) revert InvalidBatch();

        euint32 memory totalBudget = FHE.asEuint32(0);
        euint32 memory totalSpent = FHE.asEuint32(0);
        euint32 memory activeSubDaosCount = FHE.asEuint32(0);

        // Iterate through a fixed number of potential SubDAOs for this demo
        for (uint256 i = 0; i < 10; i++) { // Assuming max 10 SubDAOs for simplicity
            SubDao storage s = subDaos[batchId][i];
            if (FHE.isInitialized(s.encryptedBudget)) { // Check if this SubDAO slot is initialized
                totalBudget = totalBudget.add(s.encryptedBudget);
                totalSpent = totalSpent.add(s.encryptedSpent);
                ebool memory isActive = s.encryptedActive;
                // isActive ? activeSubDaosCount + 1 : activeSubDaosCount
                activeSubDaosCount = FHE.mux(isActive, activeSubDaosCount.add(FHE.asEuint32(1)), activeSubDaosCount);
            }
        }

        bytes32[] memory cts = new bytes32[](3);
        cts[0] = FHE.toBytes32(totalBudget);
        cts[1] = FHE.toBytes32(totalSpent);
        cts[2] = FHE.toBytes32(activeSubDaosCount);

        bytes32 stateHash = _hashCiphertexts(cts);

        uint256 requestId = FHE.requestDecryption(cts, this.myCallback.selector);
        decryptionContexts[requestId] = DecryptionContext({ batchId: batchId, stateHash: stateHash, processed: false });
        lastDecryptionRequestTime[msg.sender] = block.timestamp;
        emit DecryptionRequested(requestId, batchId);
    }

    function myCallback(uint256 requestId, bytes memory cleartexts, bytes memory proof) public {
        if (decryptionContexts[requestId].processed) revert ReplayAttempt();

        DecryptionContext memory ctx = decryptionContexts[requestId];
        // Security: Rebuild ciphertexts from current storage to ensure state consistency
        euint32 memory currentTotalBudget = FHE.asEuint32(0);
        euint32 memory currentTotalSpent = FHE.asEuint32(0);
        euint32 memory currentActiveSubDaos = FHE.asEuint32(0);

        for (uint256 i = 0; i < 10; i++) {
            SubDao storage s = subDaos[ctx.batchId][i];
            if (FHE.isInitialized(s.encryptedBudget)) {
                currentTotalBudget = currentTotalBudget.add(s.encryptedBudget);
                currentTotalSpent = currentTotalSpent.add(s.encryptedSpent);
                ebool memory isActive = s.encryptedActive;
                currentActiveSubDaos = FHE.mux(isActive, currentActiveSubDaos.add(FHE.asEuint32(1)), currentActiveSubDaos);
            }
        }

        bytes32[] memory currentCts = new bytes32[](3);
        currentCts[0] = FHE.toBytes32(currentTotalBudget);
        currentCts[1] = FHE.toBytes32(currentTotalSpent);
        currentCts[2] = FHE.toBytes32(currentActiveSubDaos);

        bytes32 currentStateHash = _hashCiphertexts(currentCts);
        if (currentStateHash != ctx.stateHash) revert StateMismatch();

        FHE.checkSignatures(requestId, cleartexts, proof);

        uint256 totalBudgetCleartext = abi.decode(cleartexts[0:32], (uint32));
        uint256 totalSpentCleartext = abi.decode(cleartexts[32:64], (uint32));
        uint256 activeSubDaosCleartext = abi.decode(cleartexts[64:96], (uint32));

        decryptionContexts[requestId].processed = true;
        emit DecryptionCompleted(requestId, ctx.batchId, totalBudgetCleartext, totalSpentCleartext, activeSubDaosCleartext);
    }

    function _hashCiphertexts(bytes32[] memory cts) internal pure returns (bytes32) {
        return keccak256(abi.encode(cts, address(this)));
    }

    function _initIfNeeded(euint32 memory val) internal pure {
        if (!FHE.isInitialized(val)) revert NotFHEInitialized();
    }

    function _requireInitialized(euint32 memory val) internal pure {
        _initIfNeeded(val);
    }
}