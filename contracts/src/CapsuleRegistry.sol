// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @title CapsuleRegistry
/// @notice Admin-less on-chain registry of CHAINREPLAY ReplayCapsule content-hash commitments on ME EVM.
/// @dev Stores only hashes and public metadata. Never store capsule bodies, logs, sources or user data.
///      `anchor` is idempotent per content hash: the first caller owns the record and later calls are no-ops.
contract CapsuleRegistry {
    /// @notice Public metadata stored for an anchored content hash.
    struct Anchor {
        address author;
        uint8 kind;
        bytes32 uriHash;
        uint64 timestamp;
    }

    /// @notice Emitted once, when a content hash is anchored for the first time.
    /// @param contentHash SHA-256 of the RFC 8785 canonical capsule body.
    /// @param author Account that sent the first anchor transaction.
    /// @param kind Non-zero public capsule kind (for example 1 = replay capsule, 2 = report).
    /// @param uriHash Hash of an optional URI pointer; zero means no URI is recorded.
    /// @param timestamp Block timestamp of the first anchor.
    event Anchored(bytes32 indexed contentHash, address indexed author, uint8 kind, bytes32 uriHash, uint64 timestamp);

    /// @notice Reverts when the content hash is the zero hash.
    error InvalidContentHash();
    /// @notice Reverts when the kind is zero.
    error InvalidKind();
    /// @notice Reverts when a hash has not been anchored.
    error NotAnchored(bytes32 contentHash);

    mapping(bytes32 => Anchor) private _anchors;
    mapping(bytes32 => bool) private _isAnchored;

    /// @notice Anchor `contentHash` with public metadata. Idempotent per hash.
    /// @dev A repeated call with an already-anchored hash returns without changing state or emitting an event.
    function anchor(bytes32 contentHash, uint8 kind, bytes32 uriHash) external {
        if (contentHash == bytes32(0)) revert InvalidContentHash();
        if (kind == 0) revert InvalidKind();
        if (_isAnchored[contentHash]) return;

        uint64 timestamp = uint64(block.timestamp);
        _anchors[contentHash] = Anchor({author: msg.sender, kind: kind, uriHash: uriHash, timestamp: timestamp});
        _isAnchored[contentHash] = true;

        emit Anchored(contentHash, msg.sender, kind, uriHash, timestamp);
    }

    /// @notice Returns true when `contentHash` has been anchored.
    function isAnchored(bytes32 contentHash) external view returns (bool) {
        return _isAnchored[contentHash];
    }

    /// @notice Returns the stored anchor for `contentHash`. Reverts when it is not anchored.
    function getAnchor(bytes32 contentHash) external view returns (Anchor memory) {
        if (!_isAnchored[contentHash]) revert NotAnchored(contentHash);
        return _anchors[contentHash];
    }
}
