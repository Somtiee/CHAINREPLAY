// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @title ReleaseAttestor
/// @notice Admin-less registry of CHAINREPLAY ReleaseGuard verdict attestations on ME EVM.
/// @dev Stores only commitments and public metadata. One attestation per report hash; duplicates revert
///      so a report verdict cannot be silently overwritten or double-counted.
contract ReleaseAttestor {
    /// @notice Verdict codes shared with the off-chain ReleaseGuard engine and CLI exit codes.
    uint8 public constant VERDICT_PASS = 0;
    uint8 public constant VERDICT_WARN = 1;
    uint8 public constant VERDICT_FAIL = 2;

    /// @notice Public metadata stored for an attested report.
    struct Attestation {
        address attestor;
        bytes32 codeHash;
        bytes32 reportHash;
        uint8 verdict;
        bytes32 releaseId;
        uint64 timestamp;
    }

    /// @notice Emitted when a report hash is attested.
    /// @param reportHash Hash of the ReleaseGuard report.
    /// @param attestor Account that sent the attestation transaction.
    /// @param codeHash Hash of the subject (candidate) bytecode.
    /// @param verdict 0 = PASS, 1 = WARN, 2 = FAIL.
    /// @param releaseId Caller-chosen release identifier.
    /// @param timestamp Block timestamp of the attestation.
    event Attested(
        bytes32 indexed reportHash,
        address indexed attestor,
        bytes32 indexed codeHash,
        uint8 verdict,
        bytes32 releaseId,
        uint64 timestamp
    );

    /// @notice Reverts when the subject code hash is the zero hash.
    error InvalidCodeHash();
    /// @notice Reverts when the report hash is the zero hash.
    error InvalidReportHash();
    /// @notice Reverts when the release id is the zero hash.
    error InvalidReleaseId();
    /// @notice Reverts when the verdict is not one of PASS, WARN or FAIL.
    error InvalidVerdict(uint8 verdict);
    /// @notice Reverts when the report hash has already been attested.
    error AlreadyAttested(bytes32 reportHash);
    /// @notice Reverts when a report hash has not been attested.
    error NotAttested(bytes32 reportHash);

    mapping(bytes32 => Attestation) private _attestations;
    mapping(bytes32 => bool) private _attested;

    /// @notice Attest the ReleaseGuard verdict for a candidate code hash and report.
    function attest(bytes32 codeHash, bytes32 reportHash, uint8 verdict, bytes32 releaseId) external {
        if (codeHash == bytes32(0)) revert InvalidCodeHash();
        if (reportHash == bytes32(0)) revert InvalidReportHash();
        if (releaseId == bytes32(0)) revert InvalidReleaseId();
        if (verdict > VERDICT_FAIL) revert InvalidVerdict(verdict);
        if (_attested[reportHash]) revert AlreadyAttested(reportHash);

        uint64 timestamp = uint64(block.timestamp);
        _attestations[reportHash] = Attestation({
            attestor: msg.sender,
            codeHash: codeHash,
            reportHash: reportHash,
            verdict: verdict,
            releaseId: releaseId,
            timestamp: timestamp
        });
        _attested[reportHash] = true;

        emit Attested(reportHash, msg.sender, codeHash, verdict, releaseId, timestamp);
    }

    /// @notice Returns true when `reportHash` has been attested.
    function isAttested(bytes32 reportHash) external view returns (bool) {
        return _attested[reportHash];
    }

    /// @notice Returns the stored attestation for `reportHash`. Reverts when it is not attested.
    function getAttestation(bytes32 reportHash) external view returns (Attestation memory) {
        if (!_attested[reportHash]) revert NotAttested(reportHash);
        return _attestations[reportHash];
    }
}
