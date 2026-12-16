// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @title VaultV2Broken (INTENTIONALLY BROKEN DEMO FIXTURE)
/// @notice Regression candidate for CHAINREPLAY ReleaseGuard: it "fixes" VaultV1's full-withdrawal lock but
///         breaks partial withdrawals that worked in V1.
/// @dev INTENTIONAL REGRESSION: `withdraw` only accepts `amount == balance`. Full withdrawal now succeeds,
///      but any partial withdrawal reverts. Do not deploy to a public network. Local/demo testnet use only,
///      with explicit owner authorization and a security review.
contract VaultV2Broken {
    mapping(address => uint256) public balanceOf;
    uint256 public totalDeposits;

    event Deposited(address indexed account, uint256 amount);
    event Withdrawn(address indexed account, uint256 amount);

    error ZeroAmount();
    error WithdrawalNotAllowed(uint256 requested, uint256 available);
    error TransferFailed();

    function deposit() external payable {
        if (msg.value == 0) revert ZeroAmount();
        balanceOf[msg.sender] += msg.value;
        totalDeposits += msg.value;
        emit Deposited(msg.sender, msg.value);
    }

    function withdraw(uint256 amount) external {
        if (amount == 0) revert ZeroAmount();
        uint256 balance = balanceOf[msg.sender];
        // INTENTIONAL REGRESSION: only a full-balance withdrawal is accepted; partial withdrawals revert.
        if (amount != balance) revert WithdrawalNotAllowed(amount, balance);

        balanceOf[msg.sender] = balance - amount;
        totalDeposits -= amount;

        (bool ok,) = payable(msg.sender).call{value: amount}("");
        if (!ok) revert TransferFailed();
        emit Withdrawn(msg.sender, amount);
    }
}
