// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {TestBase} from "./utils/TestBase.sol";
import {VaultV2Broken} from "../src/VaultV2Broken.sol";

/// @notice Demonstrates the deliberate VaultV2Broken regression: full withdrawal works, partial withdrawal reverts.
contract VaultV2BrokenTest is TestBase {
    VaultV2Broken internal vault;
    address internal constant ALICE = address(0xA11CE);

    function setUp() public {
        vault = new VaultV2Broken();
        vm.deal(ALICE, 10 ether);
    }

    function testDepositRecordsBalance() public {
        vm.prank(ALICE);
        vault.deposit{value: 1 ether}();

        assertEq(vault.balanceOf(ALICE), 1 ether);
        assertEq(vault.totalDeposits(), 1 ether);
    }

    function testFullWithdrawalSucceeds() public {
        vm.startPrank(ALICE);
        vault.deposit{value: 1 ether}();
        vault.withdraw(1 ether);
        vm.stopPrank();

        assertEq(vault.balanceOf(ALICE), 0);
        assertEq(vault.totalDeposits(), 0);
        assertEq(address(vault).balance, 0);
    }

    function testPartialWithdrawalReverts_V2_BROKEN_REGRESSION() public {
        vm.startPrank(ALICE);
        vault.deposit{value: 1 ether}();
        vm.expectRevert(abi.encodeWithSelector(VaultV2Broken.WithdrawalNotAllowed.selector, 0.4 ether, 1 ether));
        vault.withdraw(0.4 ether);
        vm.stopPrank();

        assertEq(vault.balanceOf(ALICE), 1 ether);
        assertEq(address(vault).balance, 1 ether);
    }

    function testOverWithdrawalReverts() public {
        vm.startPrank(ALICE);
        vault.deposit{value: 1 ether}();
        vm.expectRevert(abi.encodeWithSelector(VaultV2Broken.WithdrawalNotAllowed.selector, 2 ether, 1 ether));
        vault.withdraw(2 ether);
        vm.stopPrank();
    }

    function testWithdrawRejectsZeroAmount() public {
        vm.startPrank(ALICE);
        vault.deposit{value: 1 ether}();
        vm.expectRevert(VaultV2Broken.ZeroAmount.selector);
        vault.withdraw(0);
        vm.stopPrank();
    }
}
